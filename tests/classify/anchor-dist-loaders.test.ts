/**
 * 앵커 분포 레일 로더 확장(2단계) — benchmarkList·authorList·institutionList·loadVenueLens가 항목마다
 * paperIds(distinct)·anchorShare(앵커 있는 논문 기준)·dominantKey(anchorId | residual)·lastYear를 싣는다.
 * 소속은 loadPaperAnchors가 읽기 시 계산 — 벡터는 축 단위(alpha = 축 0, beta = 축 1), 벡터 없는 논문은 잔여.
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { authorList, benchmarkList, institutionList } from "@/classify/lens-queries";
import { loadVenueLens, NONE_SLUG } from "@/insights/venue-lens";
import { loadPaperAnchors } from "@/anchors/load";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { authors, benchmarks, institutions, paperAuthors, paperBenchmarks, paperInstitutions, papers, venues } from "@/db/schema";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";

// 논문 5편: A1(2021)·A2(2023) = alpha · B1(2024)·B2(2022) = beta · R(2025) = 벡터 없음(잔여)
async function seed(db: TestDb) {
  const [nips] = await db.insert(venues).values({ slug: "neurips", shortName: "NeurIPS", fullName: "NeurIPS", kind: "conference" }).returning();
  const [icml] = await db.insert(venues).values({ slug: "icml", shortName: "ICML", fullName: "ICML", kind: "conference" }).returning();
  const [A1] = await db.insert(papers).values({ title: "A1", publicationDate: "2021-01-01", venueId: nips.id }).returning();
  const [A2] = await db.insert(papers).values({ title: "A2", publicationDate: "2023-01-01", venueId: nips.id }).returning();
  const [B1] = await db.insert(papers).values({ title: "B1", publicationDate: "2024-01-01", venueId: icml.id }).returning();
  const [B2] = await db.insert(papers).values({ title: "B2", publicationDate: "2022-01-01" }).returning();
  const [R] = await db.insert(papers).values({ title: "R", publicationDate: "2025-01-01" }).returning();
  for (const p of [A1, A2]) await seedPaperVector(db, p.id, axis(0, 2));
  for (const p of [B1, B2]) await seedPaperVector(db, p.id, axis(1, 2));
  const alpha = await seedTaskAnchor(db, { slug: "alpha", paperIds: [A1.id, A2.id] });
  const beta = await seedTaskAnchor(db, { slug: "beta", paperIds: [B1.id, B2.id] });
  return { A1, A2, B1, B2, R, alpha: alpha.anchorId, beta: beta.anchorId };
}

const sorted = (ids: readonly string[]) => [...ids].sort();

describe("앵커 분포 로더 — paperIds·anchorShare·dominantKey·lastYear", () => {
  it("benchmarkList — 섞임(alpha 2/3)·전부 잔여·0편(잔여·연도 없음)", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    const [mix] = await db.insert(benchmarks).values({ name: "Mix", slug: "mix", origin: "cwc" }).returning();
    const [res] = await db.insert(benchmarks).values({ name: "Res", slug: "res", origin: "cwc" }).returning();
    await db.insert(benchmarks).values({ name: "Zero", slug: "zero", origin: "cwc" });
    await db.insert(paperBenchmarks).values([
      { paperId: s.A1.id, benchmarkId: mix.id, source: "cwc" },
      { paperId: s.A2.id, benchmarkId: mix.id, source: "cwc" },
      { paperId: s.B1.id, benchmarkId: mix.id, source: "cwc" },
      { paperId: s.R.id, benchmarkId: res.id, source: "cwc" },
    ]);
    const list = await benchmarkList(db, await loadPaperAnchors(db));
    const by = new Map(list.map((b) => [b.slug, b]));
    expect(sorted(by.get("mix")!.paperIds)).toEqual(sorted([s.A1.id, s.A2.id, s.B1.id]));
    expect(by.get("mix")!.anchorShare).toEqual([2 / 3, 1 / 3]);
    expect(by.get("mix")!.dominantKey).toBe(s.alpha);
    expect(by.get("mix")!.lastYear).toBe(2024);
    expect(by.get("mix")!.anchored).toBe(3);
    expect(by.get("res")!).toMatchObject({ anchorShare: [], anchored: 0, dominantKey: RESIDUAL_ANCHOR.key, lastYear: 2025 });
    // 0편은 분포 밖 — dominantKey null(레일 칩·필터 밖, "전체"에만)
    expect(by.get("zero")!).toMatchObject({ paperIds: [], anchorShare: [], anchored: 0, dominantKey: null, lastYear: null });
  });

  it("authorList — 문턱(3편+) 현행 · beta 우세 저자 · view 생략 시 로더가 스스로 읽는다", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    const [ann] = await db.insert(authors).values({ name: "Ann", slug: "ann" }).returning();
    const [ben] = await db.insert(authors).values({ name: "Ben", slug: "ben" }).returning();
    const [cid] = await db.insert(authors).values({ name: "Cid", slug: "cid" }).returning();
    await db.insert(paperAuthors).values([
      ...[s.A1, s.A2, s.B1, s.R].map((p, i) => ({ paperId: p.id, authorId: ann.id, position: i })),
      ...[s.B1, s.B2, s.A1].map((p) => ({ paperId: p.id, authorId: ben.id, position: 9 })),
      ...[s.A1, s.A2].map((p) => ({ paperId: p.id, authorId: cid.id, position: 8 })),
    ]);
    const list = await authorList(db);
    expect(list.map((a) => a.slug)).toEqual(["ann", "ben"]); // cid 2편 — 문턱 미달
    const [a, b] = list;
    expect(a.paperIds).toHaveLength(4);
    expect(a.anchorShare).toEqual([2 / 3, 1 / 3]); // 분모 = 앵커 있는 3편(R 제외)
    expect(a.anchored).toBe(3);
    expect(a.dominantKey).toBe(s.alpha);
    expect(a.lastYear).toBe(2025);
    expect(b.anchorShare).toEqual([1 / 3, 2 / 3]);
    expect(b.dominantKey).toBe(s.beta);
    expect(b.lastYear).toBe(2024);
  });

  it("institutionList — 링크 논문 분포 · 0편 기관은 잔여", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    const [lab] = await db.insert(institutions).values({ slug: "lab", name: "Lab" }).returning();
    await db.insert(institutions).values({ slug: "empty", name: "Empty" });
    await db.insert(paperInstitutions).values([s.A1, s.B1, s.B2].map((p) => ({ paperId: p.id, institutionId: lab.id, via: "author_affiliation" as const, authorCount: 1 })));
    const list = await institutionList(db, await loadPaperAnchors(db));
    const by = new Map(list.map((r) => [r.slug, r]));
    expect(sorted(by.get("lab")!.paperIds)).toEqual(sorted([s.A1.id, s.B1.id, s.B2.id]));
    expect(by.get("lab")!).toMatchObject({ anchorShare: [1 / 3, 2 / 3], dominantKey: s.beta, lastYear: 2024 });
    expect(by.get("empty")!).toMatchObject({ paperIds: [], anchorShare: [], dominantKey: RESIDUAL_ANCHOR.key, lastYear: null });
  });

  it("loadVenueLens — 정본 venue만 분포(미게재 행은 dominantKey null·paperIds 없음)", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    const rows = await loadVenueLens(db, await loadPaperAnchors(db));
    const by = new Map(rows.map((r) => [r.slug, r]));
    expect(sorted(by.get("neurips")!.paperIds)).toEqual(sorted([s.A1.id, s.A2.id]));
    expect(by.get("neurips")!).toMatchObject({ anchorShare: [1, 0], dominantKey: s.alpha, lastYear: 2023 });
    expect(by.get("icml")!).toMatchObject({ anchorShare: [0, 1], dominantKey: s.beta, lastYear: 2024 });
    expect(by.get("neurips")!.anchored).toBe(2);
    expect(by.get(NONE_SLUG)!).toMatchObject({ paperCount: 2, paperIds: [], anchorShare: [], anchored: 0, dominantKey: null, lastYear: 2025 });
  });
});
