import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { curatePairVerdicts, entitySections, methodEmbeddings, methods, paperMethods, papers } from "@/db/schema";
import {
  CURATE_BATCH_MAX, CURATE_FRESH_TARGET_ROUNDS, CURATE_MAX_CALLS_PER_ROUND, CURATE_PAIR_MIN_SIM, CURATE_PAPERS_PER_CANDIDATE,
  collectCandidates, countFreshBacklog, freshBatchesFor,
} from "@/curate/candidates";

/** 개념 한 개 + 링크 n편. 링크 수가 후보 분류(single)와 paperCount의 유일한 재료다. */
async function seedConcept(
  db: TestDb,
  opts: {
    slug: string; name?: string; createdAt?: Date; curatedAt?: Date | null; links?: number;
    status?: "active" | "merged" | "discarded"; origin?: "cwc" | "promoted" | "auto"; description?: string | null;
  },
): Promise<string> {
  const [m] = await db
    .insert(methods)
    .values({
      name: opts.name ?? opts.slug,
      slug: opts.slug,
      description: opts.description ?? null,
      origin: opts.origin ?? "cwc",
      status: opts.status ?? "active",
      curatedAt: opts.curatedAt ?? null,
      ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
    })
    .returning();
  for (let i = 0; i < (opts.links ?? 0); i++) {
    const [p] = await db.insert(papers).values({ title: `${opts.slug}-p${i}`, status: "ready" }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id, source: "note" });
  }
  return m.id;
}

/** 지금 쓰는 임베딩 모델 이름 — collectCandidates의 2번째(마지막) 인자이자 seedVec가 심는 값. */
const MODEL = "test-embed";
const OLD = new Date("2026-09-01T00:00:00Z");
const MID = new Date("2026-09-10T00:00:00Z");
const NEW = new Date("2026-09-15T00:00:00Z");

describe("collectCandidates — fresh = 한 번도 카드에 안 실린 개념(curated_at is null)", () => {
  it("fresh의 기준은 생성 시각이 아니라 **노출 여부**다 — 오래된 개념도 안 실렸으면 fresh다", async () => {
    const db = await createTestDb();
    // 옛날에 생겼지만 카드에 한 번도 안 실렸다 → fresh. 구 정의("지난 ok 회차 이후 생성")라면
    // 이 개념은 영영 후보가 아니었다 — 그 주에 상한에 밀린 새 개념이 조용히 사라지던 자리다.
    await seedConcept(db, { slug: "never-shown", createdAt: OLD, links: 2 });
    // 이미 실렸던 개념은 fresh가 아니다(링크 2편이라 single도 아니다).
    await seedConcept(db, { slug: "already-shown", createdAt: NEW, curatedAt: MID, links: 2 });

    const c = await collectCandidates(db, MODEL);
    expect(c.fresh.map((x) => x.slug)).toEqual(["never-shown"]);
    expect(c.single).toHaveLength(0);
  });

  it("fresh는 **오래된 것부터**(created_at 오름차순) — 밀린 개념이 다음 회차에 앞줄에 선다", async () => {
    const db = await createTestDb();
    await seedConcept(db, { slug: "c-newest", createdAt: NEW });
    await seedConcept(db, { slug: "a-oldest", createdAt: OLD });
    await seedConcept(db, { slug: "b-middle", createdAt: MID });

    const c = await collectCandidates(db, MODEL);
    expect(c.fresh.map((x) => x.slug)).toEqual(["a-oldest", "b-middle", "c-newest"]);
  });

  it("single = 링크 1편 ∧ **이미 실린 적 있는** 개념 — fresh와 겹치지 않는다(조건이 배타적이다)", async () => {
    const db = await createTestDb();
    await seedConcept(db, { slug: "zero", createdAt: OLD, curatedAt: MID, links: 0 });
    await seedConcept(db, { slug: "one-shown", createdAt: OLD, curatedAt: MID, links: 1 });
    await seedConcept(db, { slug: "one-never", createdAt: OLD, links: 1 }); // fresh 쪽이다
    await seedConcept(db, { slug: "two", createdAt: OLD, curatedAt: MID, links: 2 });

    const c = await collectCandidates(db, MODEL);
    expect(c.single.map((x) => x.slug)).toEqual(["one-shown"]);
    expect(c.fresh.map((x) => x.slug)).toEqual(["one-never"]);
  });

  it("single은 **가장 오래 안 보인 것부터**(curated_at 오름차순)", async () => {
    const db = await createTestDb();
    await seedConcept(db, { slug: "recent", createdAt: OLD, curatedAt: NEW, links: 1 });
    await seedConcept(db, { slug: "stale", createdAt: OLD, curatedAt: OLD, links: 1 });
    await seedConcept(db, { slug: "middle", createdAt: OLD, curatedAt: MID, links: 1 });

    const c = await collectCandidates(db, MODEL);
    expect(c.single.map((x) => x.slug)).toEqual(["stale", "middle", "recent"]);
  });

  it("카드에는 근거 논문이 최신순 ≤10편 실리고 paperCount는 자르기 전 전체 수다", async () => {
    const db = await createTestDb();
    const id = await seedConcept(db, { slug: "big", createdAt: NEW, links: 0 });
    // 논문 12편 — createdAt을 1일씩 벌려 최신순을 결정적으로 만든다(paper_methods에는 시각이 없다).
    for (let i = 1; i <= 12; i++) {
      const [p] = await db
        .insert(papers)
        .values({ title: `p${String(i).padStart(2, "0")}`, status: "ready", createdAt: new Date(`2026-09-${String(i).padStart(2, "0")}T00:00:00Z`) })
        .returning();
      await db.insert(paperMethods).values({ paperId: p.id, methodId: id, source: "note" });
    }

    const c = await collectCandidates(db, MODEL);
    const card = c.fresh.find((x) => x.slug === "big")!;
    expect(card.paperCount).toBe(12); // 상한 이전의 전체 링크 수
    expect(card.papers).toHaveLength(CURATE_PAPERS_PER_CANDIDATE);
    expect(card.papers.map((p) => p.title)).toEqual(["p12", "p11", "p10", "p09", "p08", "p07", "p06", "p05", "p04", "p03"]);
    expect(card.papers[0].id).toEqual(expect.any(String)); // split 제안의 paperIds 근거(T5)
  });

  it("카드에는 paperCount·origin·정의 절(없으면 CWC description)이 실린다", async () => {
    const db = await createTestDb();
    const withSection = await seedConcept(db, { slug: "with-section", createdAt: NEW, links: 3, origin: "promoted", description: "CWC 한 줄" });
    await db.insert(entitySections).values({
      entityKind: "method", entityId: withSection, sectionKey: "definition", text: "우리 층 정의", actor: "llm",
    });
    await seedConcept(db, { slug: "cwc-only", createdAt: NEW, links: 1, description: "CWC 한 줄" });
    await seedConcept(db, { slug: "empty", createdAt: NEW, links: 0 });

    const c = await collectCandidates(db, MODEL);
    const byslug = new Map(c.fresh.map((x) => [x.slug, x]));
    expect(byslug.get("with-section")).toMatchObject({ paperCount: 3, origin: "promoted", definition: "우리 층 정의" });
    expect(byslug.get("cwc-only")).toMatchObject({ paperCount: 1, definition: "CWC 한 줄" });
    expect(byslug.get("empty")).toMatchObject({ paperCount: 0, definition: null, papers: [] });
    // 같은 시각에 심은 논문들이라 순서는 못박지 않고 집합만 본다(위 테스트가 최신순을 맡는다).
    expect(byslug.get("with-section")!.papers.map((p) => p.title).sort()).toEqual(["with-section-p0", "with-section-p1", "with-section-p2"]);
  });

  it("merged·discarded 개념은 어느 목록에도 없다", async () => {
    const db = await createTestDb();
    await seedConcept(db, { slug: "gone-merged", createdAt: NEW, links: 1, status: "merged" });
    await seedConcept(db, { slug: "gone-discarded", createdAt: NEW, links: 1, status: "discarded" });
    await seedConcept(db, { slug: "alive", createdAt: NEW, links: 1 });

    const c = await collectCandidates(db, MODEL);
    expect(c.fresh.map((x) => x.slug)).toEqual(["alive"]);
    expect(c.single).toHaveLength(0);
    expect(c.pairs).toHaveLength(0);
  });

  it("상수는 스펙 §3.1의 정본 값(CURATE_BATCH_MAX 30은 이제 **묶음당**이다)", () => {
    expect(CURATE_PAIR_MIN_SIM).toBe(0.86);
    expect(CURATE_BATCH_MAX).toBe(30);
  });
});

describe("collectCandidates — 임베딩 이웃 쌍", () => {
  // 문턱을 fp 오차 없이 밟는 벡터: cosine([1,0,0], [T, sqrt(1-T²), 0]) === T 가 IEEE754에서 정확히 성립한다
  // (node 실측). 나머지 값은 X 기준 0.8557(문턱 아래)·0.99995(맨 위)로 여유를 둔다.
  const X = [1, 0, 0];
  const Y = [CURATE_PAIR_MIN_SIM, Math.sqrt(1 - CURATE_PAIR_MIN_SIM ** 2), 0]; // X와 정확히 0.86
  const W = [1, 0.01, 0]; // X와 0.99995 · Y와 0.86506
  const Q = [43, 0, 26]; // X와 0.85573 · Y와 0.73593 · W와 0.85569 — 전부 문턱 아래

  /** 쌍 시드는 링크 2편·이미 실린 적 있음이 기본 — fresh·single에 새어 들어가 단언을 흐리지 않게. */
  async function seedVec(
    db: TestDb, slug: string, vector: number[],
    opts: { links?: number; createdAt?: Date; curatedAt?: Date | null; status?: "active" | "merged" | "discarded"; hash?: string } = {},
  ) {
    const id = await seedConcept(db, {
      slug, createdAt: opts.createdAt ?? OLD, curatedAt: opts.curatedAt === undefined ? MID : opts.curatedAt,
      links: opts.links ?? 2, status: opts.status,
    });
    await db.insert(methodEmbeddings).values({ methodId: id, model: MODEL, vector, textHash: opts.hash ?? `h-${slug}`, updatedAt: OLD });
    return id;
  }

  it("문턱 0.86은 경계 포함 — 아래는 빠지고, 쌍은 유사도 내림차순", async () => {
    const db = await createTestDb();
    await seedVec(db, "x", X);
    await seedVec(db, "y", Y);
    await seedVec(db, "w", W);
    await seedVec(db, "q", Q);

    const c = await collectCandidates(db, MODEL);
    expect(c.pairs.map((p) => [p.a.slug, p.b.slug])).toEqual([
      ["w", "x"], // 0.99995
      ["w", "y"], // 0.86506
      ["x", "y"], // 0.86 — 경계 포함
    ]);
    expect(c.pairs[2].sim).toBe(CURATE_PAIR_MIN_SIM);
    expect(c.pairs.flatMap((p) => [p.a.slug, p.b.slug])).not.toContain("q");
  });

  it("쌍은 무방향 — (a,b)와 (b,a)를 두 번 싣지 않는다", async () => {
    const db = await createTestDb();
    await seedVec(db, "x", X);
    await seedVec(db, "y", Y);

    const c = await collectCandidates(db, MODEL);
    expect(c.pairs).toHaveLength(1);
    expect(c.pairs[0].a.slug < c.pairs[0].b.slug || c.pairs[0].a.id < c.pairs[0].b.id).toBe(true);
  });

  it("merged·discarded 개념의 임베딩 행은 쌍에 끼지 않는다", async () => {
    const db = await createTestDb();
    await seedVec(db, "x", X);
    await seedVec(db, "dead", X, { status: "merged" });
    await seedVec(db, "dropped", X, { status: "discarded" });

    const c = await collectCandidates(db, MODEL);
    expect(c.pairs).toHaveLength(0);
  });

  it("다른 모델로 만든 벡터는 쌍에서 빠진다 — 좌표계가 달라 0.86이 같은 뜻이 아니다", async () => {
    const db = await createTestDb();
    await seedVec(db, "x", X);
    await seedVec(db, "same-model", X);
    // 벡터는 x와 완전히 같지만(sim 1) 모델 이름이 다르다 — 쌍에 끼면 안 된다.
    const stale = await seedConcept(db, { slug: "old-model", createdAt: OLD, curatedAt: MID, links: 2 });
    await db.insert(methodEmbeddings).values({ methodId: stale, model: "legacy-embed", vector: X, textHash: "h-stale", updatedAt: OLD });

    const c = await collectCandidates(db, MODEL);
    expect(c.pairs.map((p) => [p.a.slug, p.b.slug])).toEqual([["same-model", "x"]]);
    expect(c.pairs.flatMap((p) => [p.a.slug, p.b.slug])).not.toContain("old-model");
  });

  // embed-fix — 회차 ①에서 임베딩 갱신이 실패한 개념의 벡터는 **옛 텍스트**의 것이다(해시가 안 맞는다).
  // 쌍 판정의 재료로 쓰면 바뀐 정의를 옛 좌표로 비교하게 된다. 카드 본문은 벡터를 안 쓰므로 fresh·single엔 남는다.
  it("excludeFromPairs의 개념은 벡터가 있어도 쌍에서 빠진다(fresh·single에는 여전히 뜬다)", async () => {
    const db = await createTestDb();
    await seedVec(db, "x", X);
    const y = await seedVec(db, "y", X, { curatedAt: null }); // x와 sim 1 — 제외 안 하면 쌍이다
    await seedVec(db, "w", W);

    const c = await collectCandidates(db, MODEL, { excludeFromPairs: new Set([y]) });
    expect(c.pairs.map((p) => [p.a.slug, p.b.slug])).toEqual([["w", "x"]]);
    expect(c.fresh.map((f) => f.slug)).toEqual(["y"]);
  });

  it("임베딩이 없는 개념은 쌍 후보가 아니다(fresh·single에는 여전히 뜬다)", async () => {
    const db = await createTestDb();
    await seedVec(db, "x", X);
    await seedConcept(db, { slug: "no-vec", createdAt: NEW, links: 1 });

    const c = await collectCandidates(db, MODEL);
    expect(c.pairs).toHaveLength(0);
    expect(c.fresh.map((f) => f.slug)).toEqual(["no-vec"]);
  });

  /**
   * "다르다" 기억(0050) — 지난 회차가 merge하지 않은 쌍은 curate_pair_verdicts에 distinct로 남고,
   * 두 해시가 그대로면 다시 묻지 않는다. 이게 없으면 그 쌍이 매주 묶음 상한을 먹는다(09-20 실측).
   */
  it("distinct로 기억된 쌍은 후보에서 빠진다 — 두 해시가 판정 시점과 같을 때만", async () => {
    const db = await createTestDb();
    const x = await seedVec(db, "x", X, { hash: "hx" });
    const y = await seedVec(db, "y", Y, { hash: "hy" });
    const [lo, hi] = x < y ? [x, y] : [y, x];
    const [loHash, hiHash] = x < y ? ["hx", "hy"] : ["hy", "hx"];
    await db.insert(curatePairVerdicts).values({
      aId: lo, bId: hi, textHashA: loHash, textHashB: hiHash, verdict: "distinct",
    });

    expect((await collectCandidates(db, MODEL)).pairs).toHaveLength(0);
  });

  it("한쪽 해시라도 바뀌면 그 쌍은 재상정된다 — 판정은 그때 그 텍스트에 대한 것이었다", async () => {
    const db = await createTestDb();
    const x = await seedVec(db, "x", X, { hash: "hx" });
    const y = await seedVec(db, "y", Y, { hash: "hy" });
    const [lo, hi] = x < y ? [x, y] : [y, x];
    // 판정 시점 해시를 일부러 어긋나게 적는다(= 그 뒤 y의 이름·정의가 바뀌어 재임베딩된 상태).
    const [loHash, hiHash] = x < y ? ["hx", "옛-hy"] : ["옛-hy", "hx"];
    await db.insert(curatePairVerdicts).values({
      aId: lo, bId: hi, textHashA: loHash, textHashB: hiHash, verdict: "distinct",
    });

    const c = await collectCandidates(db, MODEL);
    expect(c.pairs.map((p) => [p.a.slug, p.b.slug])).toEqual([["x", "y"]]);
  });

  it("distinct 기억은 **그 쌍만** 지운다 — 같은 개념의 다른 쌍은 살아 있다", async () => {
    const db = await createTestDb();
    const x = await seedVec(db, "x", X, { hash: "hx" });
    const w = await seedVec(db, "w", W, { hash: "hw" });
    await seedVec(db, "y", Y, { hash: "hy" });
    const [lo, hi] = x < w ? [x, w] : [w, x];
    const [loHash, hiHash] = x < w ? ["hx", "hw"] : ["hw", "hx"];
    await db.insert(curatePairVerdicts).values({ aId: lo, bId: hi, textHashA: loHash, textHashB: hiHash, verdict: "distinct" });

    const c = await collectCandidates(db, MODEL);
    expect(c.pairs.map((p) => [p.a.slug, p.b.slug])).toEqual([["w", "y"], ["x", "y"]]);
  });
});

describe("collectCandidates — 묶음별 상한·회차 내 배제", () => {
  it("상한은 **묶음마다** 30이다(합산 상한 폐지) — 쌍이 꽉 차도 fresh·single이 밀리지 않는다", async () => {
    const db = await createTestDb();
    // 같은 벡터 9개 → C(9,2)=36쌍이 전부 sim 1(이미 실린 적 있고 링크 2편이라 다른 묶음엔 없다)
    for (let i = 1; i <= 9; i++) {
      const id = await seedConcept(db, { slug: `dup-${i}`, createdAt: OLD, curatedAt: MID, links: 2 });
      await db.insert(methodEmbeddings).values({ methodId: id, model: MODEL, vector: [1, 0, 0], textHash: `h-${i}`, updatedAt: OLD });
    }
    // fresh 31개(링크 0편·한 번도 안 실림) · single 31개(링크 1편·이미 실림)
    for (let i = 1; i <= 31; i++) {
      await seedConcept(db, { slug: `fresh-${String(i).padStart(2, "0")}`, createdAt: new Date(OLD.getTime() + i * 1000), links: 0 });
    }
    for (let i = 1; i <= 31; i++) {
      await seedConcept(db, { slug: `single-${String(i).padStart(2, "0")}`, createdAt: OLD, curatedAt: new Date(OLD.getTime() + i * 1000), links: 1 });
    }

    const c = await collectCandidates(db, MODEL);
    expect(c.pairs).toHaveLength(CURATE_BATCH_MAX);
    expect(c.fresh).toHaveLength(CURATE_BATCH_MAX);
    expect(c.single).toHaveLength(CURATE_BATCH_MAX);
    // 잘리는 쪽은 **뒷줄**이다 — fresh는 가장 오래된 30, single은 가장 오래 안 보인 30.
    expect(c.fresh.at(-1)!.slug).toBe("fresh-30");
    expect(c.single.at(-1)!.slug).toBe("single-30");
  });

  /**
   * 회차 내 배제(코디네이터 추가) — 호출은 pairs → fresh → single 순서라, 쌍 카드에 이미 선 개념이
   * 뒤 묶음에 또 서면 같은 회차 안에서 두 호출이 같은 개념을 두고 엇갈린 결정을 낸다(앞 호출이
   * 병합해 죽인 개념을 뒤 호출이 개명하려 드는 식). 카드는 회차당 한 번만 선다.
   */
  it("쌍 카드에 실린 개념은 같은 회차의 fresh·single에 다시 실리지 않는다", async () => {
    const db = await createTestDb();
    // 쌍 둘 — 하나는 fresh 조건(안 실림·링크 0), 하나는 single 조건(실림·링크 1)도 같이 만족한다.
    const a = await seedConcept(db, { slug: "pair-fresh", createdAt: OLD, links: 0 });
    const b = await seedConcept(db, { slug: "pair-single", createdAt: OLD, curatedAt: MID, links: 1 });
    for (const id of [a, b]) {
      await db.insert(methodEmbeddings).values({ methodId: id, model: MODEL, vector: [1, 0, 0], textHash: `h-${id}`, updatedAt: OLD });
    }
    // 대조군 — 쌍에 없는 개념은 그대로 자기 묶음에 선다.
    await seedConcept(db, { slug: "solo-fresh", createdAt: OLD, links: 0 });
    await seedConcept(db, { slug: "solo-single", createdAt: OLD, curatedAt: MID, links: 1 });

    const c = await collectCandidates(db, MODEL);
    expect(c.pairs.map((p) => [p.a.slug, p.b.slug])).toEqual([["pair-fresh", "pair-single"]]);
    expect(c.fresh.map((x) => x.slug)).toEqual(["solo-fresh"]);
    expect(c.single.map((x) => x.slug)).toEqual(["solo-single"]);
  });

  it("개념이 없으면 세 목록 모두 빈 배열(호출자가 호출 0으로 판단할 재료)", async () => {
    const db = await createTestDb();
    expect(await collectCandidates(db, MODEL)).toEqual({ fresh: [], single: [], pairs: [] });
  });
});

/**
 * 밀림 방지(10-04) — fresh 묶음 수는 고정 1장이 아니라 백로그에서 계산한다: ⌈fresh 수 ÷ (30 × 목표 회차 2)⌉,
 * 회차 호출 상한 6에서 다른 묶음(pairs·single)이 쓰는 호출을 뺀 만큼까지. 종전에는 269종이 주 30종씩 9주였다.
 */
describe("fresh 묶음 수 — 백로그에서 계산한다", () => {
  it("상수: 목표 회차 2 · 회차 호출 상한 6", () => {
    expect(CURATE_FRESH_TARGET_ROUNDS).toBe(2);
    expect(CURATE_MAX_CALLS_PER_ROUND).toBe(6);
  });

  it("freshBatchesFor — 0이면 0장 · 60종까지 1장 · 그 위는 ⌈n ÷ 60⌉ · 상한은 6 − 다른 묶음 호출 수", () => {
    expect(freshBatchesFor(0, 0)).toBe(0);
    expect(freshBatchesFor(1, 2)).toBe(1);
    expect(freshBatchesFor(60, 2)).toBe(1);
    expect(freshBatchesFor(61, 2)).toBe(2);
    expect(freshBatchesFor(180, 2)).toBe(3);
    // 10-04 실측 백로그 269종: ⌈269 ÷ 60⌉ = 5장을 원하지만 pairs·single이 한 장씩 쓰면 4장(120종)까지.
    expect(freshBatchesFor(269, 2)).toBe(4);
    expect(freshBatchesFor(269, 1)).toBe(5);
    expect(freshBatchesFor(1000, 0)).toBe(6);
  });

  it("백로그가 한 장을 넘으면 여러 장 분량을 오래된 순으로 돌려준다 — 다른 묶음이 비면 그 호출 몫도 fresh가 쓴다", async () => {
    const db = await createTestDb();
    for (let i = 1; i <= 130; i++) {
      await seedConcept(db, { slug: `fresh-${String(i).padStart(3, "0")}`, createdAt: new Date(OLD.getTime() + i * 1000), links: 0 });
    }
    expect(await countFreshBacklog(db)).toBe(130);
    const c = await collectCandidates(db, MODEL);
    // ⌈130 ÷ 60⌉ = 3장 = 90종(pairs·single이 비어 상한 6에 안 걸린다).
    expect(c.fresh).toHaveLength(3 * CURATE_BATCH_MAX);
    expect([c.fresh[0].slug, c.fresh.at(-1)!.slug]).toEqual(["fresh-001", "fresh-090"]);
    expect(c.single).toEqual([]);
  });

  it("호출 상한에 걸리면 상한만큼만 — single이 한 장을 쓰면 fresh는 5장(150종)까지", async () => {
    const db = await createTestDb();
    for (let i = 1; i <= 400; i++) {
      await seedConcept(db, { slug: `fresh-${String(i).padStart(3, "0")}`, createdAt: new Date(OLD.getTime() + i * 1000), links: 0 });
    }
    await seedConcept(db, { slug: "one-shown", createdAt: OLD, curatedAt: MID, links: 1 });
    const c = await collectCandidates(db, MODEL);
    expect(c.single.map((x) => x.slug)).toEqual(["one-shown"]);
    expect(c.fresh).toHaveLength((CURATE_MAX_CALLS_PER_ROUND - 1) * CURATE_BATCH_MAX);
  });

  it("countFreshBacklog — 활성이고 한 번도 안 실린 개념만 센다", async () => {
    const db = await createTestDb();
    await seedConcept(db, { slug: "never", createdAt: OLD });
    await seedConcept(db, { slug: "shown", createdAt: OLD, curatedAt: MID });
    await seedConcept(db, { slug: "gone", createdAt: OLD, status: "merged" });
    expect(await countFreshBacklog(db)).toBe(1);
  });
});
