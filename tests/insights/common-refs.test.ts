import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperReferences, paperReception } from "@/db/schema";
import { aggregateCommonRefs, commonPriorWorks, commonFollowUps } from "@/insights/common-refs";

// G-2d 기능 2 — 공통 선행/후속 집계(Connected Papers식).
// 서재 밖 문헌을 정규화 키(제목 지문 — normalizeFingerprint 재사용)로 그룹핑,
// 공통 인용 수 N 이상만 상위 목록으로.

describe("aggregateCommonRefs — 순수 집계", () => {
  const corpus = [
    { id: "c1", title: "Attention Is All You Need", s2Id: "S-A", arxivId: "1706.03762" },
    { id: "c2", title: "Paper B", s2Id: "S-B", arxivId: null },
    { id: "c3", title: "Paper C", s2Id: null, arxivId: "2301.11111" },
  ];

  it("제목 지문으로 그룹핑한다 — 식별자가 달라도(또는 없어도) 같은 제목이면 한 항목으로 합산", () => {
    const rows = [
      { paperId: "c1", title: "Deep Residual Learning", s2Id: "S-X", arxivId: null, citationCount: 100 },
      // 하이픈·대소문자·공백 변형 — normalizeFingerprint가 같게 정규화
      { paperId: "c2", title: "Deep Residual  learning", s2Id: null, arxivId: "1512.03385", citationCount: null },
      { paperId: "c3", title: "deep residual learning", s2Id: null, arxivId: null, citationCount: null },
    ];
    const out = aggregateCommonRefs(rows, corpus, { min: 3, limit: 10 });
    expect(out).toHaveLength(1);
    expect(out[0].count).toBe(3);
    expect(out[0].citedBy.sort()).toEqual(["c1", "c2", "c3"]);
    // 대표 필드는 첫 non-null — arxivId는 두 번째 행에서 채워진다
    expect(out[0].arxivId).toBe("1512.03385");
    expect(out[0].s2Id).toBe("S-X");
    expect(out[0].citationCount).toBe(100);
  });

  it("같은 논문이 한 문헌을 중복 언급해도 count는 distinct 논문 수", () => {
    const rows = [
      { paperId: "c1", title: "Dup Ref", s2Id: null, arxivId: null },
      { paperId: "c1", title: "Dup Ref", s2Id: null, arxivId: null },
      { paperId: "c2", title: "Dup Ref", s2Id: null, arxivId: null },
      { paperId: "c3", title: "Dup Ref", s2Id: null, arxivId: null },
    ];
    const out = aggregateCommonRefs(rows, corpus, { min: 3, limit: 10 });
    expect(out).toHaveLength(1);
    expect(out[0].count).toBe(3);
  });

  it("서재 보유 문헌은 제외한다 — s2Id·arxivId·제목 지문 어느 쪽 매칭이든", () => {
    const rows = [
      // s2Id 매칭 → 제외
      { paperId: "c1", title: "다른 제목", s2Id: "S-B", arxivId: null },
      { paperId: "c2", title: "다른 제목", s2Id: "S-B", arxivId: null },
      { paperId: "c3", title: "다른 제목", s2Id: "S-B", arxivId: null },
      // arxivId 매칭 → 제외
      { paperId: "c1", title: null, s2Id: null, arxivId: "2301.11111" },
      { paperId: "c2", title: null, s2Id: null, arxivId: "2301.11111" },
      { paperId: "c3", title: null, s2Id: null, arxivId: "2301.11111" },
      // 제목 지문 매칭 → 제외(식별자 없이 제목만 일치)
      { paperId: "c1", title: "Attention is all you need", s2Id: null, arxivId: null },
      { paperId: "c2", title: "Attention is all you need", s2Id: null, arxivId: null },
      { paperId: "c3", title: "Attention is all you need", s2Id: null, arxivId: null },
    ];
    expect(aggregateCommonRefs(rows, corpus, { min: 3, limit: 10 })).toHaveLength(0);
  });

  it("min 미만은 잘리고, 정렬은 count 내림 → citationCount 내림", () => {
    const mk = (pid: string, title: string, cc: number | null) => ({ paperId: pid, title, s2Id: null, arxivId: null, citationCount: cc });
    const rows = [
      mk("c1", "Three A", 10), mk("c2", "Three A", 10), mk("c3", "Three A", 10),
      mk("c1", "Three B", 999), mk("c2", "Three B", 999), mk("c3", "Three B", 999),
      mk("c1", "Only Two", 5000), mk("c2", "Only Two", 5000),
    ];
    const out = aggregateCommonRefs(rows, corpus, { min: 3, limit: 10 });
    expect(out.map((r) => r.title)).toEqual(["Three B", "Three A"]);
  });

  it("제목도 식별자도 없는 행은 건너뛴다 / 제목 없고 식별자만 있으면 식별자 키로 집계", () => {
    const rows = [
      { paperId: "c1", title: null, s2Id: null, arxivId: null },
      { paperId: "c1", title: null, s2Id: "S-Z", arxivId: null },
      { paperId: "c2", title: null, s2Id: "S-Z", arxivId: null },
      { paperId: "c3", title: null, s2Id: "S-Z", arxivId: null },
    ];
    const out = aggregateCommonRefs(rows, corpus, { min: 3, limit: 10 });
    expect(out).toHaveLength(1);
    expect(out[0].s2Id).toBe("S-Z");
  });
});

describe("commonPriorWorks — paperReferences 로더 결합", () => {
  it("서재 3편이 공통 인용하는 서재 밖 문헌만 N≥3으로 나온다", async () => {
    const db = await createTestDb();
    const [p1] = await db.insert(papers).values({ title: "Mine A", s2Id: "MA" }).returning();
    const [p2] = await db.insert(papers).values({ title: "Mine B", s2Id: "MB" }).returning();
    const [p3] = await db.insert(papers).values({ title: "Mine C", s2Id: "MC" }).returning();

    await db.insert(paperReferences).values([
      { paperId: p1.id, citedTitle: "Common Prior", citedS2Id: "X", citedArxivId: "2401.00001", citedCitationCount: 300 },
      { paperId: p2.id, citedTitle: "Common  prior", citedS2Id: null, citedArxivId: null },
      { paperId: p3.id, citedTitle: "common prior", citedS2Id: null, citedArxivId: null },
      // 보유 논문(제외)·2편 공통(문턱 미만)
      { paperId: p1.id, citedTitle: "Mine B", citedS2Id: "MB" },
      { paperId: p1.id, citedTitle: "Rare", citedS2Id: "R" },
      { paperId: p2.id, citedTitle: "Rare", citedS2Id: "R" },
    ]);

    const out = await commonPriorWorks(db, { min: 3, limit: 10 });
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe("Common Prior");
    expect(out[0].count).toBe(3);
    expect(out[0].arxivId).toBe("2401.00001");
    expect(out[0].citedBy.sort()).toEqual([p1.id, p2.id, p3.id].sort());
  });
});

describe("commonFollowUps — paperReception 동형 집계(서재 밖에서 내 서재를 인용)", () => {
  it("서재 밖 인용자가 내 서재 3편을 인용하면 나온다 — 보유 인용자는 제외", async () => {
    const db = await createTestDb();
    const [p1] = await db.insert(papers).values({ title: "Mine A", s2Id: "MA" }).returning();
    const [p2] = await db.insert(papers).values({ title: "Mine B", s2Id: "MB" }).returning();
    const [p3] = await db.insert(papers).values({ title: "Mine C", s2Id: "MC" }).returning();

    await db.insert(paperReception).values([
      { paperId: p1.id, source: "s2_context", text: "…", citingTitle: "Follow Up Survey", citingS2Id: "F", citingArxivId: "2402.00002" },
      { paperId: p2.id, source: "s2_context", text: "…", citingTitle: "Follow up survey", citingS2Id: null, citingArxivId: null },
      { paperId: p3.id, source: "s2_context", text: "…", citingTitle: "follow-up survey", citingS2Id: "F", citingArxivId: null },
      // 서재 보유 논문이 인용자로 등장 → 제외
      { paperId: p1.id, source: "s2_context", text: "…", citingTitle: "Mine C", citingS2Id: "MC", citingArxivId: null },
      { paperId: p2.id, source: "s2_context", text: "…", citingTitle: "Mine C", citingS2Id: "MC", citingArxivId: null },
      { paperId: p3.id, source: "s2_context", text: "…", citingTitle: "Mine C", citingS2Id: "MC", citingArxivId: null },
    ]);

    const out = await commonFollowUps(db, { min: 3, limit: 10 });
    expect(out).toHaveLength(1);
    expect(out[0].title).toBe("Follow Up Survey");
    expect(out[0].count).toBe(3);
    expect(out[0].arxivId).toBe("2402.00002");
  });
});
