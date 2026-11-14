import { describe, it, expect } from "vitest";
import { cohortMedians } from "@/graph/query2";
import { cleanEvidence, pickEvidence } from "@/graph/lineage";

describe("동년 중앙값(별빛 띠 §10) — 해마다 서재가 인용한 그해 논문들의 인용 수 중앙값", () => {
  it("같은 논문(cited_s2_id)은 한 번만, 행마다 다르면 가장 큰 수", () => {
    const rows = [
      { citedS2Id: "a", citedYear: 2020, citedCitationCount: 10 },
      { citedS2Id: "a", citedYear: 2020, citedCitationCount: 14 },
      { citedS2Id: "b", citedYear: 2020, citedCitationCount: 100 },
      { citedS2Id: "c", citedYear: 2020, citedCitationCount: 1 },
      { citedS2Id: "d", citedYear: 2021, citedCitationCount: 5 },
      { citedS2Id: "e", citedYear: 2021, citedCitationCount: 7 },
    ];
    expect(cohortMedians(rows)).toEqual({ 2020: 14, 2021: 6 });
  });
  it("연도·인용 수·S2 id가 없는 행은 세지 않는다", () => {
    expect(cohortMedians([
      { citedS2Id: null, citedYear: 2020, citedCitationCount: 3 },
      { citedS2Id: "x", citedYear: null, citedCitationCount: 3 },
      { citedS2Id: "y", citedYear: 2020, citedCitationCount: null },
    ])).toEqual({});
  });
});

describe("왜 이어졌나 — 본문 인용 문장 고르기·다듬기", () => {
  it("공백 한 칸, 줄바꿈 하이픈은 뒤가 소문자일 때만 잇는다, 길면 자른다", () => {
    expect(cleanEvidence("a  par- ticular\n case of Self- Attention")).toBe("a particular case of Self- Attention");
    expect(cleanEvidence("x".repeat(400), 300)).toHaveLength(300);
  });
  it("쌍마다 절 순위가 앞선 문장(방법 → 실험 → 관련 → 서론 → 기타), 같으면 먼저 나온 문장", () => {
    const m = pickEvidence([
      { citingId: "p", citedId: "q", ord: 0, sentence: "intro one", section: "intro" },
      { citingId: "p", citedId: "q", ord: 3, sentence: "method late", section: "method" },
      { citingId: "p", citedId: "q", ord: 2, sentence: "method early", section: "method" },
      { citingId: "r", citedId: "p", ord: 1, sentence: "related", section: "related" },
    ]);
    expect(m.get("p|q")).toEqual({ sentence: "method early", section: "method" });
    expect(m.get("r|p")).toEqual({ sentence: "related", section: "related" });
  });
});
