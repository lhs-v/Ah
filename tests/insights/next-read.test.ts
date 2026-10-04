import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, citations } from "@/db/schema";
import {
  nextReadScore,
  rankNextRead,
  loadNextReadCandidates,
  internalCitationCounts,
  type NextReadInput,
} from "@/insights/next-read";

describe("nextReadScore — 확정 계약 점수식", () => {
  it("내부피인용*2 + log10(1+cite) + trending 보너스", () => {
    // internal=3 → 6, citationCount=99 → log10(100)=2, trending>0 → +1 = 9
    expect(nextReadScore({ internalCitations: 3, citationCount: 99, trendingScore: 0.5 })).toBeCloseTo(9, 5);
  });
  it("trendingScore 0/음수는 보너스 없음", () => {
    expect(nextReadScore({ internalCitations: 0, citationCount: 0, trendingScore: 0 })).toBeCloseTo(0, 5);
    expect(nextReadScore({ internalCitations: 0, citationCount: 0, trendingScore: -1 })).toBeCloseTo(0, 5);
  });
  it("null 계량은 0 취급(방어)", () => {
    expect(nextReadScore({ internalCitations: 1, citationCount: null, trendingScore: null })).toBeCloseTo(2, 5);
  });
  it("내부 중심성이 세계 인용보다 가중된다(×2)", () => {
    const central = nextReadScore({ internalCitations: 2, citationCount: 0, trendingScore: 0 }); // 4
    const worldly = nextReadScore({ internalCitations: 0, citationCount: 1000, trendingScore: 0 }); // log10(1001)≈3
    expect(central).toBeGreaterThan(worldly);
  });
});

describe("rankNextRead — 정렬", () => {
  it("점수 내림차순, 동점은 내부피인용→세계인용→id 안정", () => {
    const inputs: NextReadInput[] = [
      { paperId: "a", title: "A", internalCitations: 0, citationCount: 9, trendingScore: 0 }, // 1
      { paperId: "b", title: "B", internalCitations: 5, citationCount: 0, trendingScore: 0 }, // 10
      { paperId: "c", title: "C", internalCitations: 1, citationCount: 9, trendingScore: 1 }, // 2+1+1=4
    ];
    const ranked = rankNextRead(inputs);
    expect(ranked.map((r) => r.paperId)).toEqual(["b", "c", "a"]);
  });
});

describe("loadNextReadCandidates — 서버 후보", () => {
  it("내부 피인용을 citations에서 집계해 점수 상위 N을 낸다", async () => {
    const db = await createTestDb();
    const [p1] = await db.insert(papers).values({ title: "Central", citationCount: 10 }).returning();
    const [p2] = await db.insert(papers).values({ title: "Peripheral", citationCount: 500 }).returning();
    const [p3] = await db.insert(papers).values({ title: "Citer" }).returning();
    // p3 → p1, p2 → p1 (p1의 내부 피인용 2). p3 → p2 (p2의 내부 피인용 1).
    await db.insert(citations).values([
      { citingId: p3.id, citedId: p1.id, tier: "nominal", origin: "local", status: "auto" },
      { citingId: p2.id, citedId: p1.id, tier: "nominal", origin: "local", status: "auto" },
      { citingId: p3.id, citedId: p2.id, tier: "nominal", origin: "local", status: "auto" },
    ]);
    const cands = await loadNextReadCandidates(db, 5);
    // p1: 2*2 + log10(11)≈1.04 = 5.04 ; p2: 1*2 + log10(501)≈2.7 = 4.7 ; p3: 0 + 0 = 0
    expect(cands[0].paperId).toBe(p1.id);
    expect(cands[0].internalCitations).toBe(2);
    expect(cands[0].worldCitations).toBe(10);
    expect(cands.map((c) => c.paperId)).toEqual([p1.id, p2.id, p3.id]);
  });

  it("limit을 지킨다", async () => {
    const db = await createTestDb();
    for (let i = 0; i < 4; i++) await db.insert(papers).values({ title: `P${i}` });
    const cands = await loadNextReadCandidates(db, 2);
    expect(cands.length).toBe(2);
  });
});

describe("internalCitationCounts — 서재 내부 피인용(citedId 빈도) 한 벌", () => {
  it("인용된 논문만 키로 · 인용한 서재 논문 수", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    const [c] = await db.insert(papers).values({ title: "C" }).returning();
    await db.insert(citations).values([
      { citingId: a.id, citedId: c.id, origin: "local", status: "auto" },
      { citingId: b.id, citedId: c.id, origin: "local", status: "auto" },
      { citingId: c.id, citedId: a.id, origin: "s2", status: "auto" },
    ]);
    const m = await internalCitationCounts(db);
    expect(m.get(c.id)).toBe(2);
    expect(m.get(a.id)).toBe(1);
    expect(m.has(b.id)).toBe(false);
  });

  it("확정된 인용(auto·approved)만 센다 — 거절(rejected)·판정 대기(pending)는 지도·계보처럼 빠진다", async () => {
    const db = await createTestDb();
    const ps = await db.insert(papers).values(["T", "W", "X", "Y", "Z"].map((title) => ({ title }))).returning();
    const [t, w, x, y, z] = ps;
    await db.insert(citations).values([
      { citingId: w.id, citedId: t.id, origin: "local", status: "auto" },
      { citingId: x.id, citedId: t.id, origin: "local", status: "approved" },
      { citingId: y.id, citedId: t.id, origin: "local", status: "pending" },
      { citingId: z.id, citedId: t.id, origin: "local", status: "rejected" },
      { citingId: t.id, citedId: w.id, origin: "local", status: "rejected" },
    ]);
    const m = await internalCitationCounts(db);
    expect(m.get(t.id)).toBe(2);
    expect(m.has(w.id)).toBe(false);
  });
});
