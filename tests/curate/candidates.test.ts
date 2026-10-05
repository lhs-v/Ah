import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { curatePairVerdicts, entitySections, methodEmbeddings, methods, paperMethods, papers } from "@/db/schema";
import {
  CURATE_BATCH_MAX, CURATE_FRESH_MAX_BATCHES, CURATE_FRESH_TARGET_DAYS, CURATE_FRESH_TARGET_ROUNDS, CURATE_PAIR_MIN_SIM,
  CURATE_PAPERS_PER_CANDIDATE, CURATE_RECHECK_MAX_BATCHES, NO_TEXT_HASH,
  collectCandidates, countFreshBacklog, countRecheckBacklog, freshBatchesFor, freshCyclePlan,
} from "@/curate/candidates";

/** 개념 한 개 + 링크 n편. 링크 수는 paperCount의 재료일 뿐이다 — 후보 분류는 편수를 보지 않는다(10-05, 구 single은 1편만 받았다). */
async function seedConcept(
  db: TestDb,
  opts: {
    slug: string; name?: string; createdAt?: Date; curatedAt?: Date | null; links?: number;
    status?: "active" | "merged" | "discarded"; origin?: "cwc" | "promoted" | "auto"; description?: string | null;
    /** 개별 카드로 마지막에 실렸을 때의 본문 지문(0066) — 기본 null = 아직 개별 기록 없음. */
    curatedTextHash?: string | null;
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
      curatedTextHash: opts.curatedTextHash ?? null,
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
    // 이미 실렸던 개념은 fresh가 아니다(개별로 본 지문이 그대로라 다시 볼 개념도 아니다 — 임베딩 없음 = "").
    await seedConcept(db, { slug: "already-shown", createdAt: NEW, curatedAt: MID, links: 2, curatedTextHash: NO_TEXT_HASH });

    const c = await collectCandidates(db, MODEL);
    expect(c.fresh.map((x) => x.slug)).toEqual(["never-shown"]);
    expect(c.recheck).toHaveLength(0);
  });

  it("fresh는 **오래된 것부터**(created_at 오름차순) — 밀린 개념이 다음 회차에 앞줄에 선다", async () => {
    const db = await createTestDb();
    await seedConcept(db, { slug: "c-newest", createdAt: NEW });
    await seedConcept(db, { slug: "a-oldest", createdAt: OLD });
    await seedConcept(db, { slug: "b-middle", createdAt: MID });

    const c = await collectCandidates(db, MODEL);
    expect(c.fresh.map((x) => x.slug)).toEqual(["a-oldest", "b-middle", "c-newest"]);
  });

  it("recheck = **이미 실린 적 있고** 개별 기록이 없는 개념 — 논문 편수와 무관하고 fresh와 겹치지 않는다(조건이 배타적이다)", async () => {
    const db = await createTestDb();
    // 구 single은 링크 1편만 받았다 — 0편·2편 이상은 쌍 카드로만 실리면 개별 판정을 영영 못 받았다(10-05에 편수 조건을 뺐다).
    await seedConcept(db, { slug: "zero", createdAt: OLD, curatedAt: MID, links: 0 });
    await seedConcept(db, { slug: "one-shown", createdAt: OLD, curatedAt: MID, links: 1 });
    await seedConcept(db, { slug: "one-never", createdAt: OLD, links: 1 }); // fresh 쪽이다
    await seedConcept(db, { slug: "two", createdAt: OLD, curatedAt: MID, links: 2 });

    const c = await collectCandidates(db, MODEL);
    expect(c.recheck.map((x) => x.slug)).toEqual(["one-shown", "two", "zero"]); // 같은 시각이라 slug 순
    expect(c.fresh.map((x) => x.slug)).toEqual(["one-never"]);
  });

  it("recheck는 **가장 오래 안 보인 것부터**(curated_at 오름차순)", async () => {
    const db = await createTestDb();
    await seedConcept(db, { slug: "recent", createdAt: OLD, curatedAt: NEW, links: 1 });
    await seedConcept(db, { slug: "stale", createdAt: OLD, curatedAt: OLD, links: 1 });
    await seedConcept(db, { slug: "middle", createdAt: OLD, curatedAt: MID, links: 1 });

    const c = await collectCandidates(db, MODEL);
    expect(c.recheck.map((x) => x.slug)).toEqual(["stale", "middle", "recent"]);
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
    expect(c.recheck).toHaveLength(0);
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

  /** 쌍 시드는 링크 2편·이미 실린 적 있음이 기본 — fresh·recheck에 새어 들어가 단언을 흐리지 않게. */
  async function seedVec(
    db: TestDb, slug: string, vector: number[],
    opts: { links?: number; createdAt?: Date; curatedAt?: Date | null; status?: "active" | "merged" | "discarded"; hash?: string } = {},
  ) {
    // 개별로 본 지문 = 지금 지문 — 쌍 시드가 "다시 볼 개념"으로 새어 들어가지 않게(안 실린 시드는 어차피 fresh다).
    const id = await seedConcept(db, {
      slug, createdAt: opts.createdAt ?? OLD, curatedAt: opts.curatedAt === undefined ? MID : opts.curatedAt,
      links: opts.links ?? 2, status: opts.status, curatedTextHash: opts.hash ?? `h-${slug}`,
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
  // 쌍 판정의 재료로 쓰면 바뀐 정의를 옛 좌표로 비교하게 된다. 카드 본문은 벡터를 안 쓰므로 fresh·recheck엔 남는다.
  it("excludeFromPairs의 개념은 벡터가 있어도 쌍에서 빠진다(fresh·recheck에는 여전히 뜬다)", async () => {
    const db = await createTestDb();
    await seedVec(db, "x", X);
    const y = await seedVec(db, "y", X, { curatedAt: null }); // x와 sim 1 — 제외 안 하면 쌍이다
    await seedVec(db, "w", W);

    const c = await collectCandidates(db, MODEL, { excludeFromPairs: new Set([y]) });
    expect(c.pairs.map((p) => [p.a.slug, p.b.slug])).toEqual([["w", "x"]]);
    expect(c.fresh.map((f) => f.slug)).toEqual(["y"]);
  });

  it("임베딩이 없는 개념은 쌍 후보가 아니다(fresh·recheck에는 여전히 뜬다)", async () => {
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
  it("쌍은 한 장(30)에서 잘리고, 쌍이 꽉 차도 fresh·recheck은 밀리지 않는다 — 둘은 여러 장 분량을 그대로 돌려준다", async () => {
    const db = await createTestDb();
    // 같은 벡터 9개 → C(9,2)=36쌍이 전부 sim 1(이미 실렸고 개별로 본 지문도 그대로라 다른 묶음엔 없다)
    for (let i = 1; i <= 9; i++) {
      const id = await seedConcept(db, { slug: `dup-${i}`, createdAt: OLD, curatedAt: MID, links: 2, curatedTextHash: `h-${i}` });
      await db.insert(methodEmbeddings).values({ methodId: id, model: MODEL, vector: [1, 0, 0], textHash: `h-${i}`, updatedAt: OLD });
    }
    // fresh 31개(한 번도 안 실림) · recheck 31개(이미 실렸고 개별 기록 없음)
    for (let i = 1; i <= 31; i++) {
      await seedConcept(db, { slug: `fresh-${String(i).padStart(2, "0")}`, createdAt: new Date(OLD.getTime() + i * 1000), links: 0 });
    }
    for (let i = 1; i <= 31; i++) {
      await seedConcept(db, { slug: `again-${String(i).padStart(2, "0")}`, createdAt: OLD, curatedAt: new Date(OLD.getTime() + i * 1000), links: 1 });
    }

    const c = await collectCandidates(db, MODEL);
    expect(c.pairs).toHaveLength(CURATE_BATCH_MAX);
    // fresh는 두 장(60종) 이하의 백로그라 전부 실린다(freshBatchesFor — 장으로 자르는 것은 runCurate) — 쌍·recheck에 밀리지 않는다.
    expect(c.fresh).toHaveLength(31);
    expect(c.fresh.at(-1)!.slug).toBe("fresh-31");
    // recheck도 한 장에서 자르지 않는다(구 single은 30에서 잘랐다) — 31종이면 두 장 분량이고 순서는 가장 오래 안 본 것부터.
    expect(c.recheck).toHaveLength(31);
    expect([c.recheck[0].slug, c.recheck.at(-1)!.slug]).toEqual(["again-01", "again-31"]);
    expect(c.recheckDeferred).toBeUndefined();
  });

  /**
   * 회차 내 배제(코디네이터 추가) — 호출은 pairs → fresh → recheck 순서라, 쌍 카드에 이미 선 개념이
   * 뒤 묶음에 또 서면 같은 회차 안에서 두 호출이 같은 개념을 두고 엇갈린 결정을 낸다(앞 호출이
   * 병합해 죽인 개념을 뒤 호출이 개명하려 드는 식). 카드는 회차당 한 번만 선다.
   */
  it("쌍 카드에 실린 개념은 같은 회차의 fresh·recheck에 다시 실리지 않는다", async () => {
    const db = await createTestDb();
    // 쌍 둘 — 하나는 fresh 조건(안 실림·링크 0), 하나는 recheck 조건(실림·개별 기록 없음)도 같이 만족한다.
    const a = await seedConcept(db, { slug: "pair-fresh", createdAt: OLD, links: 0 });
    const b = await seedConcept(db, { slug: "pair-recheck", createdAt: OLD, curatedAt: MID, links: 1 });
    for (const id of [a, b]) {
      await db.insert(methodEmbeddings).values({ methodId: id, model: MODEL, vector: [1, 0, 0], textHash: `h-${id}`, updatedAt: OLD });
    }
    // 대조군 — 쌍에 없는 개념은 그대로 자기 묶음에 선다.
    await seedConcept(db, { slug: "solo-fresh", createdAt: OLD, links: 0 });
    await seedConcept(db, { slug: "solo-recheck", createdAt: OLD, curatedAt: MID, links: 1 });

    const c = await collectCandidates(db, MODEL);
    expect(c.pairs.map((p) => [p.a.slug, p.b.slug])).toEqual([["pair-fresh", "pair-recheck"]]);
    expect(c.fresh.map((x) => x.slug)).toEqual(["solo-fresh"]);
    expect(c.recheck.map((x) => x.slug)).toEqual(["solo-recheck"]);
  });

  it("개념이 없으면 세 목록 모두 빈 배열(호출자가 호출 0으로 판단할 재료)", async () => {
    const db = await createTestDb();
    expect(await collectCandidates(db, MODEL)).toEqual({ fresh: [], recheck: [], pairs: [] });
  });
});

/**
 * 다시 볼 개념(recheck — 구 single)은 변화가 있을 때만(10-05 감사 결론: 답이 바뀔 수 없으면 다시 묻지 않는다) — 개별 카드(fresh·recheck)로
 * 실렸을 때의 본문 지문(`methods.curated_text_hash`)이 없거나 지금 지문(`method_embeddings.text_hash`, 없으면 "")과 다를 때만 싣는다.
 * 논문 편수는 조건이 아니다(10-05 레퍼런스 조사: 다시 보는 계기는 근거 수가 아니라 내용의 변화).
 * 회차를 실제로 굴려 "한 번 서고 조용해진다"를 보는 쪽은 tests/curate/recheck-on-change.test.ts다 — 여기는 선별 규칙만.
 */
describe("collectCandidates — recheck은 개별로 안 봤거나 본문이 바뀐 것만", () => {
  /** 이미 실린 개념(기본 논문 1편) + (선택) 임베딩 행. `seen` = 개별로 본 지문(null = 기록 없음), `now` = 지금 지문(undefined = 임베딩 없음). */
  async function seedOne(db: TestDb, slug: string, o: { seen: string | null; now?: string; links?: number; model?: string; vector?: number[] }) {
    const id = await seedConcept(db, { slug, createdAt: OLD, curatedAt: MID, links: o.links ?? 1, curatedTextHash: o.seen });
    if (o.now !== undefined) {
      // 벡터는 개념마다 다른 축 — 쌍이 생겨 recheck에서 빠지는 일이 없게(쌍 배제는 아래 마지막 테스트가 따로 본다).
      await db.insert(methodEmbeddings).values({ methodId: id, model: o.model ?? MODEL, vector: o.vector ?? axis(), textHash: o.now, updatedAt: OLD });
    }
    return id;
  }
  let nextAxis = 0;
  const axis = () => { const v = Array.from({ length: 16 }, () => 0); v[nextAxis++ % 16] = 1; return v; };

  it("개별로 본 지문이 지금 지문과 같으면 싣지 않고, 다르면 싣는다 — 기록이 없으면(null) 싣는다", async () => {
    const db = await createTestDb();
    await seedOne(db, "same", { seen: "h1", now: "h1" });
    await seedOne(db, "changed", { seen: "h-old", now: "h-new" });
    await seedOne(db, "no-record", { seen: null, now: "h3" }); // 쌍 카드로만 실렸거나 이 칸이 생기기 전에 실린 개념

    const c = await collectCandidates(db, MODEL);
    expect(c.recheck.map((x) => x.slug).sort()).toEqual(["changed", "no-record"]);
    // 후보는 고를 때 읽은 지문을 싣고 나간다 — runCurate가 이 값으로 도장을 찍는다.
    expect(Object.fromEntries(c.recheck.map((x) => [x.slug, x.textHash]))).toEqual({ changed: "h-new", "no-record": "h3" });
  });

  it("임베딩이 없는 개념의 지문은 빈 문자열이다 — 기록 없음(null)이면 싣고, ''로 본 적 있으면 조용하고, 임베딩이 생기면 다시 싣는다", async () => {
    const db = await createTestDb();
    expect(NO_TEXT_HASH).toBe("");
    await seedOne(db, "novec-new", { seen: null });
    await seedOne(db, "novec-seen", { seen: NO_TEXT_HASH });
    await seedOne(db, "vec-arrived", { seen: NO_TEXT_HASH, now: "h-first" });
    await seedOne(db, "vec-lost", { seen: "h-had" }); // 임베딩 행이 사라진 것도 지문의 변화다

    const c = await collectCandidates(db, MODEL);
    expect(c.recheck.map((x) => x.slug).sort()).toEqual(["novec-new", "vec-arrived", "vec-lost"]);
    expect(c.recheck.find((x) => x.slug === "novec-new")!.textHash).toBe(NO_TEXT_HASH);
  });

  it("논문 편수는 조건이 아니다 — 0편·2편 이상도 개별 기록이 없거나 본문이 바뀌면 서고, 그대로면 몇 편이든 안 선다", async () => {
    const db = await createTestDb();
    await seedOne(db, "two-changed", { seen: "h-old", now: "h-new", links: 2 });
    await seedOne(db, "zero-no-record", { seen: null, now: "h", links: 0 });
    await seedOne(db, "five-no-record", { seen: null, links: 5 });
    await seedOne(db, "one-same", { seen: "h1", now: "h1", links: 1 });
    await seedOne(db, "three-same", { seen: "h3", now: "h3", links: 3 });
    await seedOne(db, "zero-same", { seen: NO_TEXT_HASH, links: 0 });

    const c = await collectCandidates(db, MODEL);
    expect(c.recheck.map((x) => [x.slug, x.paperCount]).sort()).toEqual([["five-no-record", 5], ["two-changed", 2], ["zero-no-record", 0]]);
  });

  it("countRecheckBacklog — 선별과 같은 식을 SQL로 센다(개별 기록 없음 · 지문 다름 · 임베딩 없음 '' · 활성·이미 실린 것만)", async () => {
    const db = await createTestDb();
    await seedOne(db, "changed", { seen: "h-old", now: "h-new", links: 2 });       // 선다
    await seedOne(db, "no-record", { seen: null, now: "h", links: 0 });            // 선다
    await seedOne(db, "novec-no-record", { seen: null });                          // 선다
    await seedOne(db, "vec-arrived", { seen: NO_TEXT_HASH, now: "h-first" });      // 선다
    await seedOne(db, "same", { seen: "h1", now: "h1" });                          // 조용
    await seedOne(db, "novec-seen", { seen: NO_TEXT_HASH });                       // 조용
    await seedConcept(db, { slug: "never", createdAt: OLD });                      // fresh — 다시 볼 개념이 아니다
    await seedConcept(db, { slug: "gone", createdAt: OLD, curatedAt: MID, status: "merged" });

    expect(await countRecheckBacklog(db)).toBe(4);
    expect((await collectCandidates(db, MODEL)).recheck).toHaveLength(4);
  });

  it("지문은 모델·이번 회차 임베딩 실패와 무관하게 그 행의 text_hash다 — 쌍 재료에서 빠진 개념도 '지문 없음'이 아니다", async () => {
    const db = await createTestDb();
    await seedOne(db, "other-model", { seen: "h1", now: "h1", model: "legacy-embed" });
    const failed = await seedOne(db, "embed-failed", { seen: "h2", now: "h2" });

    const c = await collectCandidates(db, MODEL, { excludeFromPairs: new Set([failed]) });
    expect(c.recheck).toEqual([]); // 둘 다 본 지문 그대로다 — ""로 읽었다면 둘 다 섰다
  });

  it("안전판 — 10장(300종)을 넘치면 가장 오래 안 본 300종만 싣고 넘긴 수를 알린다 · 변한 것만 줄을 선다(그대로인 개념은 줄에 없다)", async () => {
    const db = await createTestDb();
    expect(CURATE_RECHECK_MAX_BATCHES).toBe(10);
    const max = CURATE_RECHECK_MAX_BATCHES * CURATE_BATCH_MAX;
    const row = (i: number) => ({
      name: `changed-${String(i).padStart(3, "0")}`, slug: `changed-${String(i).padStart(3, "0")}`,
      createdAt: OLD, curatedAt: new Date(OLD.getTime() + i * 1000), curatedTextHash: "옛",
    });
    await db.insert(methods).values(Array.from({ length: max }, (_, i) => row(i + 1)));
    await seedConcept(db, { slug: "aaa-quiet", createdAt: OLD, curatedAt: OLD, links: 1, curatedTextHash: NO_TEXT_HASH }); // 가장 오래됐지만 그대로다

    // 딱 300종이면 전부 싣고 넘긴 것이 없다.
    const full = await collectCandidates(db, MODEL);
    expect(full.recheck).toHaveLength(max);
    expect(full.recheckDeferred).toBeUndefined();

    // 301종째 — 가장 최근에 본 하나가 다음 회차로 넘어간다.
    await db.insert(methods).values(row(max + 1));
    const over = await collectCandidates(db, MODEL);
    expect(over.recheck).toHaveLength(max);
    expect([over.recheck[0].slug, over.recheck.at(-1)!.slug]).toEqual(["changed-001", "changed-300"]);
    expect(over.recheckDeferred).toBe(1);
  });

  it("이번 회차 쌍 카드에 서는 개념은 지문이 달라도 recheck에서 빠진다(기존 회차 내 배제) — 지문 기록은 그대로라 다음 회차에 선다", async () => {
    const db = await createTestDb();
    await seedOne(db, "pair-a", { seen: null, now: "ha", vector: [0, 0, 0, 1] });
    await seedOne(db, "pair-b", { seen: "h-old", now: "hb", vector: [0, 0, 0, 1] });

    const c = await collectCandidates(db, MODEL);
    expect(c.pairs.map((p) => [p.a.slug, p.b.slug])).toEqual([["pair-a", "pair-b"]]);
    expect(c.recheck).toEqual([]);
  });
});

/**
 * 규모와 무관하게 5회차(5주)에 한 바퀴(10-05) — fresh 묶음 수는 백로그와 **개념의 나이**에서 계산한다: 개념마다 기한(생성 + 35일)까지
 * 남은 회차 수 r(5→1)의 1/r씩 싣는다. 종전(10-04) 식은 회차 호출 상한 6에 잘려 백로그가 클수록 회차 수가 늘었고, 상한 없이 "남은 것의
 * 1/5"만 실으면 등비수열이라 끝나지 않는다.
 */
describe("fresh 묶음 수 — 백로그와 나이에서 계산한다", () => {
  const DAY = 86_400_000;
  const T0 = new Date("2026-10-05T00:00:00Z");
  const at = (days: number) => new Date(T0.getTime() + days * DAY);
  const born = (n: number, when: Date) => Array.from({ length: n }, () => when);

  /** 주기 7일로 회차를 돌려 회차별 실은 수를 낸다(오래된 것부터 실린다 — collectCandidates의 정렬). 새 개념 유입은 `arrivals`(회차 번호 → 수). */
  function simulate(initial: number, arrivals: Record<number, number> = {}): number[] {
    let backlog = born(initial, T0);
    const loaded: number[] = [];
    for (let round = 0; backlog.length > 0 && round < 20; round++) {
      // 회차는 주기보다 조금 늦게 돈다(데몬 틱) — 한 시간 늦어도 표가 같아야 한다.
      const now = new Date(T0.getTime() + round * 7 * DAY + 3_600_000);
      if (arrivals[round]) backlog = [...backlog, ...born(arrivals[round], now)];
      const take = Math.min(backlog.length, freshBatchesFor(backlog, now).batches * CURATE_BATCH_MAX);
      loaded.push(take);
      backlog = backlog.slice(take);
    }
    return loaded;
  }

  it("상수: 목표 35일 · 5회차 · 안전판 40장", () => {
    expect(CURATE_FRESH_TARGET_DAYS).toBe(35);
    expect(CURATE_FRESH_TARGET_ROUNDS).toBe(5);
    expect(CURATE_FRESH_MAX_BATCHES).toBe(40);
  });

  it("0이면 0장 · 두 장(60종) 이하의 백로그는 나이와 무관하게 그 회차에 전부", () => {
    expect(freshBatchesFor([], T0)).toEqual({ batches: 0, capped: false });
    expect(freshBatchesFor(born(1, T0), T0).batches).toBe(1);
    expect(freshBatchesFor(born(30, T0), T0).batches).toBe(1);
    expect(freshBatchesFor(born(31, T0), T0).batches).toBe(2);
    expect(freshBatchesFor(born(60, T0), T0).batches).toBe(2);
  });

  it("방금 생긴 큰 백로그는 1/5을 장 단위로 올려 싣고, 나이가 들수록 몫이 커져 기한(35일)이 지난 개념은 전부 싣는다", () => {
    expect(freshBatchesFor(born(150, T0), T0).batches).toBe(1);          // 150 ÷ 5 = 30 → 1장
    expect(freshBatchesFor(born(151, T0), T0).batches).toBe(2);          // 30.2 → 2장
    expect(freshBatchesFor(born(150, T0), at(8)).batches).toBe(2);       // 남은 회차 4 → 37.5종 → 2장
    expect(freshBatchesFor(born(150, T0), at(15)).batches).toBe(2);      // 남은 회차 3 → 50종 → 2장
    expect(freshBatchesFor(born(150, T0), at(22)).batches).toBe(3);      // 남은 회차 2 → 75종 → 3장
    expect(freshBatchesFor(born(150, T0), at(29)).batches).toBe(5);      // 남은 회차 1 → 전부
    expect(freshBatchesFor(born(150, T0), at(60)).batches).toBe(5);      // 기한이 지났다 → 전부
    // 섞인 나이: 기한 지난 90종(전부) + 방금 생긴 150종(1/5 = 30) = 120종 → 4장
    expect(freshBatchesFor([...born(90, at(-40)), ...born(150, T0)], T0).batches).toBe(4);
  });

  it("한꺼번에 생긴 백로그는 규모와 무관하게 다섯 회차에 끝난다 — 269종 · 1,000종 · 3,000종의 회차별 실은 수", () => {
    expect(simulate(269)).toEqual([60, 60, 60, 60, 29]);
    expect(simulate(1000)).toEqual([210, 210, 210, 210, 160]);
    expect(simulate(3000)).toEqual([600, 600, 600, 600, 600]);
    expect(simulate(100)).toEqual([30, 30, 40]); // 작은 백로그는 남은 것이 두 장 이하가 되는 회차에 일찍 끝난다
  });

  it("새 개념이 매주 들어와도 처음 백로그는 다섯 회차 안에 다 실린다(오래된 것부터) — 회차당 몫이 유입을 따라 는다", () => {
    const loaded = simulate(1000, { 1: 100, 2: 100, 3: 100 });
    expect(loaded.slice(0, 5).reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(1000);
    expect(loaded.length).toBeLessThanOrEqual(8); // 마지막 유입(3회차)도 그 뒤 다섯 회차 안에 끝난다
  });

  it("freshCyclePlan — 같은 식을 주기마다 굴려 센 회차 수(운영 화면 '소요' 줄의 재료) · 입력 순서 무관 · 없으면 0", () => {
    expect(freshCyclePlan(born(269, T0), T0, 7)).toEqual({ batches: 2, rounds: 5, capped: false });
    expect(freshCyclePlan(born(1000, T0), T0, 7)).toEqual({ batches: 7, rounds: 5, capped: false });
    expect(freshCyclePlan(born(40, T0), T0, 7)).toEqual({ batches: 2, rounds: 1, capped: false });
    expect(freshCyclePlan([], T0, 7)).toEqual({ batches: 0, rounds: 0, capped: false });
    // 주기가 길면 회차당 몫이 커진다(기한 35일은 그대로) · 기한이 지난 백로그는 한 회차.
    expect(freshCyclePlan(born(269, T0), T0, 14).rounds).toBe(3);
    expect(freshCyclePlan(born(269, at(-40)), T0, 7)).toEqual({ batches: 9, rounds: 1, capped: false });
    // 섞인 나이를 뒤섞어 줘도 오래된 것부터 실린다 — 정렬한 입력과 같은 답.
    const mixed = [...born(100, T0), ...born(90, at(-40)), ...born(100, at(-10))];
    expect(freshCyclePlan(mixed, T0, 7)).toEqual(freshCyclePlan([...mixed].reverse(), T0, 7));
  });

  it("안전판 — 한 회차 40장을 넘는 몫은 40장으로 자르고 capped를 싣는다", () => {
    expect(freshBatchesFor(born(1200, at(-40)), T0)).toEqual({ batches: 40, capped: false });
    expect(freshBatchesFor(born(1201, at(-40)), T0)).toEqual({ batches: 40, capped: true });
    expect(freshBatchesFor(born(6001, T0), T0)).toEqual({ batches: 40, capped: true });
  });

  it("collectCandidates — 큰 백로그는 여러 장 분량을 오래된 순으로 돌려주고, 장 수는 pairs·recheck 묶음과 무관하다", async () => {
    const db = await createTestDb();
    const now = new Date(OLD.getTime() + DAY);
    for (let i = 1; i <= 130; i++) {
      await seedConcept(db, { slug: `fresh-${String(i).padStart(3, "0")}`, createdAt: new Date(OLD.getTime() + i * 1000), links: 0 });
    }
    await seedConcept(db, { slug: "one-shown", createdAt: OLD, curatedAt: MID, links: 1 });
    expect(await countFreshBacklog(db)).toBe(130);
    // 생긴 지 하루: 130 ÷ 5 = 26종 → 1장.
    const young = await collectCandidates(db, MODEL, { now });
    expect(young.fresh).toHaveLength(CURATE_BATCH_MAX);
    expect([young.fresh[0].slug, young.fresh.at(-1)!.slug]).toEqual(["fresh-001", "fresh-030"]);
    expect(young.recheck.map((x) => x.slug)).toEqual(["one-shown"]);
    expect(young.freshCapped).toBeUndefined();
    // 기한(35일)이 지났다: 전부.
    const overdue = await collectCandidates(db, MODEL, { now: new Date(OLD.getTime() + 40 * DAY) });
    expect(overdue.fresh).toHaveLength(130);
  });

  it("countFreshBacklog — 활성이고 한 번도 안 실린 개념만 센다", async () => {
    const db = await createTestDb();
    await seedConcept(db, { slug: "never", createdAt: OLD });
    await seedConcept(db, { slug: "shown", createdAt: OLD, curatedAt: MID });
    await seedConcept(db, { slug: "gone", createdAt: OLD, status: "merged" });
    expect(await countFreshBacklog(db)).toBe(1);
  });
});
