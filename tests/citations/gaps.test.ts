import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperReferences } from "@/db/schema";
import { citationGaps, gapAnchorId, gapStem } from "@/citations/gaps";

describe("citationGaps — 코퍼스 밖 공통 인용 빈틈 (§5.1)", () => {
  it("3편이 공통 인용하는 X가 1위, 1편만 인용하는 Y가 2위, 코퍼스 보유 K는 제외된다", async () => {
    const db = await createTestDb();

    // 코퍼스 논문 3편 삽입
    const [p1] = await db.insert(papers).values({ title: "Paper A", s2Id: "A" }).returning();
    const [p2] = await db.insert(papers).values({ title: "Paper B", s2Id: "B" }).returning();
    const [p3] = await db.insert(papers).values({ title: "Paper C", s2Id: "C" }).returning();
    // 코퍼스 보유 K
    await db.insert(papers).values({ title: "Known", s2Id: "K" }).returning();

    // X: 3편 모두 인용
    await db.insert(paperReferences).values([
      { paperId: p1.id, citedS2Id: "X", citedTitle: "Gap X", citedCitationCount: 500 },
      { paperId: p2.id, citedS2Id: "X", citedTitle: "Gap X", citedCitationCount: 500 },
      { paperId: p3.id, citedS2Id: "X", citedTitle: "Gap X", citedCitationCount: 500 },
    ]);
    // Y: 1편만 인용
    await db.insert(paperReferences).values([
      { paperId: p1.id, citedS2Id: "Y", citedTitle: "Gap Y", citedCitationCount: 200 },
    ]);
    // K: 코퍼스에 있으므로 제외돼야 함
    await db.insert(paperReferences).values([
      { paperId: p1.id, citedS2Id: "K", citedTitle: "Known", citedCitationCount: 999 },
      { paperId: p2.id, citedS2Id: "K", citedTitle: "Known", citedCitationCount: 999 },
    ]);

    const gaps = await citationGaps(db, 10);

    expect(gaps[0].citedS2Id).toBe("X");
    expect(gaps[0].citers).toBe(3);
    // 감사 B5 A107: "N편"을 펼쳐 근거 논문으로 — 인용한 내 서재 논문 id(정렬)를 함께 싣는다.
    expect(gaps[0].citerIds).toEqual([p1.id, p2.id, p3.id].sort());
    expect(gaps[1].citerIds).toEqual([p1.id]);
    expect(gaps[1].citedS2Id).toBe("Y");
    expect(gaps[1].citers).toBe(1);
    // K는 결과에 없어야 함
    expect(gaps.find((g) => g.citedS2Id === "K")).toBeUndefined();
  });

  it("citedS2Id가 없을 때 citedArxivId로 집계한다", async () => {
    const db = await createTestDb();
    const [p1] = await db.insert(papers).values({ title: "Paper A", s2Id: "A2" }).returning();
    const [p2] = await db.insert(papers).values({ title: "Paper B", s2Id: "B2" }).returning();

    // citedS2Id null, citedArxivId 있음 — 2편 인용
    await db.insert(paperReferences).values([
      { paperId: p1.id, citedS2Id: null, citedArxivId: "2301.00001", citedTitle: "ArXiv Gap", citedCitationCount: 100 },
      { paperId: p2.id, citedS2Id: null, citedArxivId: "2301.00001", citedTitle: "ArXiv Gap", citedCitationCount: 100 },
    ]);

    const gaps = await citationGaps(db, 10);
    expect(gaps).toHaveLength(1);
    expect(gaps[0].citedArxivId).toBe("2301.00001");
    expect(gaps[0].citers).toBe(2);
  });
});

describe("gapStem · gapAnchorId — 빈틈 표(/recommend 원천별 보기 — 옛 /gaps) 행 앵커가 쓰는 한 벌", () => {
  it("S2 id 우선, 없으면 arxiv: 접두 · 행 id는 gap- 접두", () => {
    expect(gapStem({ citedS2Id: "abc", citedArxivId: "2301.00001" })).toBe("abc");
    expect(gapStem({ citedS2Id: null, citedArxivId: "2301.00001" })).toBe("arxiv:2301.00001");
    expect(gapAnchorId({ citedS2Id: "abc", citedArxivId: null })).toBe("gap-abc");
    expect(gapAnchorId({ citedS2Id: null, citedArxivId: "2301.00001" })).toBe("gap-arxiv:2301.00001");
  });
});
