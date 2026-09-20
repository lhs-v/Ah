import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { entitySections, methodEmbeddings, methods, paperMethods, papers } from "@/db/schema";
import { CURATE_BATCH_MAX, CURATE_PAIR_MIN_SIM, CURATE_PAPERS_PER_CANDIDATE, collectCandidates } from "@/curate/candidates";

/** 개념 한 개 + 링크 n편. 링크 수가 후보 분류(single)와 paperCount의 유일한 재료다. */
async function seedConcept(
  db: TestDb,
  opts: { slug: string; name?: string; createdAt?: Date; links?: number; status?: "active" | "merged" | "discarded"; origin?: "cwc" | "promoted" | "auto"; description?: string | null },
): Promise<string> {
  const [m] = await db
    .insert(methods)
    .values({
      name: opts.name ?? opts.slug,
      slug: opts.slug,
      description: opts.description ?? null,
      origin: opts.origin ?? "cwc",
      status: opts.status ?? "active",
      ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
    })
    .returning();
  for (let i = 0; i < (opts.links ?? 0); i++) {
    const [p] = await db.insert(papers).values({ title: `${opts.slug}-p${i}`, status: "ready" }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id, source: "note" });
  }
  return m.id;
}

/** 지금 쓰는 임베딩 모델 이름 — collectCandidates의 3번째 인자이자 seedVec가 심는 값. */
const MODEL = "test-embed";
const OLD = new Date("2026-09-01T00:00:00Z");
const SINCE = new Date("2026-09-10T00:00:00Z");
const NEW = new Date("2026-09-15T00:00:00Z");

describe("collectCandidates — fresh·single", () => {
  it("since=null(첫 큐레이션)이면 fresh는 비어 있다 — created_at이 0049 적용 시각이라 '새로움'이 아니다(R4)", async () => {
    const db = await createTestDb();
    await seedConcept(db, { slug: "old-one", createdAt: OLD, links: 2 });
    await seedConcept(db, { slug: "new-one", createdAt: NEW, links: 1 });

    const c = await collectCandidates(db, null, MODEL);
    expect(c.fresh).toEqual([]);
    // 첫 회차에도 single·pairs는 그대로 돈다(정리할 거리는 이 둘이 낸다).
    expect(c.single.map((x) => x.slug)).toEqual(["new-one"]);
  });

  it("since 이후 생성분만 fresh — since와 같은 시각은 제외(엄격 초과)", async () => {
    const db = await createTestDb();
    await seedConcept(db, { slug: "old-one", createdAt: OLD, links: 2 });
    await seedConcept(db, { slug: "on-since", createdAt: SINCE, links: 2 });
    await seedConcept(db, { slug: "new-one", createdAt: NEW, links: 2 });

    const c = await collectCandidates(db, SINCE, MODEL);
    expect(c.fresh.map((x) => x.slug)).toEqual(["new-one"]);
  });

  it("single = 링크 정확히 1편 — 0편·2편은 아니다(slug 오름차순)", async () => {
    const db = await createTestDb();
    await seedConcept(db, { slug: "zero", createdAt: OLD, links: 0 });
    await seedConcept(db, { slug: "b-one", createdAt: OLD, links: 1 });
    await seedConcept(db, { slug: "a-one", createdAt: OLD, links: 1 });
    await seedConcept(db, { slug: "two", createdAt: OLD, links: 2 });

    const c = await collectCandidates(db, SINCE, MODEL);
    expect(c.single.map((x) => x.slug)).toEqual(["a-one", "b-one"]);
    expect(c.fresh).toHaveLength(0);
  });

  it("fresh에 이미 든 개념은 single에 다시 싣지 않는다(상한 두 칸·프롬프트 중복 방지)", async () => {
    const db = await createTestDb();
    await seedConcept(db, { slug: "brand-new", createdAt: NEW, links: 1 });
    await seedConcept(db, { slug: "old-single", createdAt: OLD, links: 1 });

    const c = await collectCandidates(db, SINCE, MODEL);
    expect(c.fresh.map((x) => x.slug)).toEqual(["brand-new"]);
    expect(c.single.map((x) => x.slug)).toEqual(["old-single"]);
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

    const c = await collectCandidates(db, SINCE, MODEL);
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

    const c = await collectCandidates(db, SINCE, MODEL);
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

    const c = await collectCandidates(db, SINCE, MODEL);
    expect(c.fresh.map((x) => x.slug)).toEqual(["alive"]);
    expect(c.single).toHaveLength(0);
    expect(c.pairs).toHaveLength(0);
  });

  it("상수는 스펙 §3.1의 정본 값", () => {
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

  async function seedVec(db: TestDb, slug: string, vector: number[], opts: { links?: number; createdAt?: Date; status?: "active" | "merged" | "discarded" } = {}) {
    const id = await seedConcept(db, { slug, createdAt: opts.createdAt ?? OLD, links: opts.links ?? 2, status: opts.status });
    await db.insert(methodEmbeddings).values({ methodId: id, model: MODEL, vector, textHash: `h-${slug}`, updatedAt: OLD });
    return id;
  }

  it("문턱 0.86은 경계 포함 — 아래는 빠지고, 쌍은 유사도 내림차순", async () => {
    const db = await createTestDb();
    await seedVec(db, "x", X);
    await seedVec(db, "y", Y);
    await seedVec(db, "w", W);
    await seedVec(db, "q", Q);

    const c = await collectCandidates(db, SINCE, MODEL);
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

    const c = await collectCandidates(db, SINCE, MODEL);
    expect(c.pairs).toHaveLength(1);
    expect(c.pairs[0].a.slug < c.pairs[0].b.slug || c.pairs[0].a.id < c.pairs[0].b.id).toBe(true);
  });

  it("merged·discarded 개념의 임베딩 행은 쌍에 끼지 않는다", async () => {
    const db = await createTestDb();
    await seedVec(db, "x", X);
    await seedVec(db, "dead", X, { status: "merged" });
    await seedVec(db, "dropped", X, { status: "discarded" });

    const c = await collectCandidates(db, SINCE, MODEL);
    expect(c.pairs).toHaveLength(0);
  });

  it("다른 모델로 만든 벡터는 쌍에서 빠진다 — 좌표계가 달라 0.86이 같은 뜻이 아니다", async () => {
    const db = await createTestDb();
    await seedVec(db, "x", X);
    await seedVec(db, "same-model", X);
    // 벡터는 x와 완전히 같지만(sim 1) 모델 이름이 다르다 — 쌍에 끼면 안 된다.
    const stale = await seedConcept(db, { slug: "old-model", createdAt: OLD, links: 2 });
    await db.insert(methodEmbeddings).values({ methodId: stale, model: "legacy-embed", vector: X, textHash: "h-stale", updatedAt: OLD });

    const c = await collectCandidates(db, SINCE, MODEL);
    expect(c.pairs.map((p) => [p.a.slug, p.b.slug])).toEqual([["same-model", "x"]]);
    expect(c.pairs.flatMap((p) => [p.a.slug, p.b.slug])).not.toContain("old-model");
  });

  it("임베딩이 없는 개념은 쌍 후보가 아니다(fresh·single에는 여전히 뜬다)", async () => {
    const db = await createTestDb();
    await seedVec(db, "x", X);
    await seedConcept(db, { slug: "no-vec", createdAt: NEW, links: 1 });

    const c = await collectCandidates(db, SINCE, MODEL);
    expect(c.pairs).toHaveLength(0);
    expect(c.fresh.map((f) => f.slug)).toEqual(["no-vec"]);
  });
});

describe("collectCandidates — 합산 상한", () => {
  it("쌍이 상한을 넘으면 쌍만 30개(유사도 상위) — fresh·single은 0", async () => {
    const db = await createTestDb();
    // 같은 벡터 9개 → C(9,2)=36쌍이 전부 sim 1
    for (let i = 1; i <= 9; i++) {
      const id = await seedConcept(db, { slug: `dup-${i}`, createdAt: NEW, links: 1 });
      await db.insert(methodEmbeddings).values({ methodId: id, model: MODEL, vector: [1, 0, 0], textHash: `h-${i}`, updatedAt: OLD });
    }

    const c = await collectCandidates(db, SINCE, MODEL);
    expect(c.pairs).toHaveLength(CURATE_BATCH_MAX);
    expect(c.fresh).toHaveLength(0);
    expect(c.single).toHaveLength(0);
  });

  it("쌍 → fresh → single 순으로 30칸을 채운다", async () => {
    const db = await createTestDb();
    // 쌍 1개(둘 다 링크 2편·옛날 생성이라 fresh·single 아님)
    for (const slug of ["pair-a", "pair-b"]) {
      const id = await seedConcept(db, { slug, createdAt: OLD, links: 2 });
      await db.insert(methodEmbeddings).values({ methodId: id, model: MODEL, vector: [1, 0, 0], textHash: `h-${slug}`, updatedAt: OLD });
    }
    // fresh 20개(링크 0편 — single 아님)
    for (let i = 1; i <= 20; i++) await seedConcept(db, { slug: `fresh-${String(i).padStart(2, "0")}`, createdAt: NEW, links: 0 });
    // single 15개(옛날 생성·링크 1편)
    for (let i = 1; i <= 15; i++) await seedConcept(db, { slug: `single-${String(i).padStart(2, "0")}`, createdAt: OLD, links: 1 });

    const c = await collectCandidates(db, SINCE, MODEL);
    expect(c.pairs).toHaveLength(1);
    expect(c.fresh).toHaveLength(20);
    expect(c.single).toHaveLength(CURATE_BATCH_MAX - 1 - 20); // 9
    expect(c.pairs.length + c.fresh.length + c.single.length).toBe(CURATE_BATCH_MAX);
    // 잘린 single은 slug 오름차순 앞쪽부터 남는다(결정적)
    expect(c.single.map((s) => s.slug)).toEqual(
      ["01", "02", "03", "04", "05", "06", "07", "08", "09"].map((n) => `single-${n}`),
    );
  });

  it("개념이 없으면 세 목록 모두 빈 배열(호출자가 호출 0으로 판단할 재료)", async () => {
    const db = await createTestDb();
    expect(await collectCandidates(db, null, MODEL)).toEqual({ fresh: [], single: [], pairs: [] });
  });
});
