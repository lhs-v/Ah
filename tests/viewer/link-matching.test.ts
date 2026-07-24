import { describe, it, expect } from "vitest";
import { leadingRefNumber, matchReference } from "@/app/papers/[id]/link-layer";
import type { ReferenceRow } from "@/citations/references-view";

// 필요한 필드만 채운 ReferenceRow 캐스팅 헬퍼 (기존 테스트 관례 — 불필요 필드 생략)
function row(citedTitle: string | null): ReferenceRow {
  return {
    citedTitle,
    citedS2Id: null, citedArxivId: null, citedYear: null, citedAuthors: [],
    citedCitationCount: null, citedOpenAccessPdfUrl: null,
    state: "info_only", corpusPaperId: null,
    tier: null, grade: 0, mentionCount: 0, influential: false, sections: [],
    source: "s2",
  } as ReferenceRow;
}

describe("matchReference — 제목 지문 매칭", () => {
  it("(a) 정상 제목 지문 포함 → 해당 ReferenceRow 매칭", () => {
    const rows = [
      row("Attention Is All You Need"),
      row("Deep Residual Learning for Image Recognition"),
    ];
    // 항목 텍스트에 "Attention Is All You Need" 지문(attentionisallyouneed)이 포함된다
    const entry = "[1] A. Vaswani et al. Attention Is All You Need. NeurIPS 2017.";
    const result = matchReference(entry, rows);
    expect(result).not.toBeNull();
    expect(result!.citedTitle).toBe("Attention Is All You Need");
  });

  it("(b) 최장 일치 우선 — 두 후보 제목이 모두 포함될 때 긴 쪽", () => {
    // "Attention" 지문은 12자 이상이 아니면 안 되므로, 두 제목 모두 SHORT_FP(12) 이상이어야 한다.
    // "Attention Networks" (attentionnetworks, 18자) > 가능한 짧은 쪽도 12자 이상으로 세팅.
    const shortTitle = "Attention Nets"; // attentionnets = 14자 (>= 12)
    const longTitle  = "Attention Networks in NLP"; // attentionnetworksinlp = 21자 (>= 12, 더 길다)
    const rows = [row(shortTitle), row(longTitle)];
    // 항목 텍스트에 두 지문이 모두 포함되도록 구성
    const entry = "B. Author. Attention Networks in NLP via Attention Nets. 2020.";
    const result = matchReference(entry, rows);
    expect(result).not.toBeNull();
    // 지문이 더 긴 longTitle이 선택되어야 한다
    expect(result!.citedTitle).toBe(longTitle);
  });

  it("(c) 짧은 제목(지문 <12자) → 항목 텍스트에 우연 포함돼도 미매칭 (SHORT_FP 가드 검증)", () => {
    // "Graph Nets" → 정규화 지문 "graphnets" = 9자 < SHORT_FP(12)
    const rows = [row("Graph Nets")];
    // 항목 텍스트에 "graphnets"가 우연히 포함되도록
    const entry = "[5] C. Author. Graph Nets and Beyond. 2019.";
    const result = matchReference(entry, rows);
    // SHORT_FP 가드에 의해 매칭 거부 → null
    expect(result).toBeNull();
  });

  it("(d) 아무 후보도 포함 안 되면 null", () => {
    const rows = [
      row("Attention Is All You Need"),
      row("Deep Residual Learning for Image Recognition"),
    ];
    const entry = "[99] Z. Nobody. Completely unrelated paper title. 2023.";
    expect(matchReference(entry, rows)).toBeNull();
  });
});

describe("leadingRefNumber — 선두 [n] 파싱", () => {
  it("[12] 로 시작하는 텍스트에서 12를 반환한다", () => {
    expect(leadingRefNumber("[12] A. Author et al. Some title. 2021.")).toBe(12);
  });

  it("앞에 공백이 있어도 [3] 을 반환한다", () => {
    expect(leadingRefNumber("  [3] B. Author. Another title.")).toBe(3);
  });

  it("[n] 마커가 없으면 null", () => {
    expect(leadingRefNumber("Vaswani et al. Attention Is All You Need. 2017.")).toBeNull();
  });
});
