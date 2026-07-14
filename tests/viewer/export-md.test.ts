import { describe, it, expect } from "vitest";
import { exportMarkdown, type ExportHighlight, type ExportAnswer } from "@/viewer/export-md";

// export-md는 참조 구현 features/annotate.js exportMarkdown 포맷 + AI Q&A 섹션 이식:
//  - 제목 헤딩(# … — 읽기 노트) + 요약 줄(하이라이트 수).
//  - 페이지별 ## p.N 그룹, 각 하이라이트는 인용 블록(> …) + 색 라벨, 메모는 📝 블록.
//  - 신 요소: 하이라이트에 딸린 AI 질문·답변을 그 인용 아래 Q/A로. Obsidian 호환 헤딩(##/###).

function hl(over: Partial<ExportHighlight> & { id: string }): ExportHighlight {
  return {
    id: over.id,
    page: over.page ?? 1,
    color: over.color ?? "yellow",
    selectedText: over.selectedText ?? "발췌",
    comment: over.comment ?? null,
  };
}

describe("exportMarkdown", () => {
  it("제목·페이지 그룹·인용·색 라벨·메모를 포맷한다", () => {
    const md = exportMarkdown({
      title: "Attention Is All You Need",
      highlights: [
        hl({ id: "a", page: 2, color: "green", selectedText: "self-attention", comment: "핵심 메모" }),
      ],
      answers: [],
    });
    expect(md).toContain("# Attention Is All You Need — 읽기 노트");
    // 하이라이트 수 요약
    expect(md).toContain("하이라이트 1개");
    // 페이지 헤딩(Obsidian 호환 ##)
    expect(md).toContain("## p.2");
    // 인용 블록 + 색 라벨(초록)
    expect(md).toContain("> self-attention");
    expect(md).toContain("초록");
    // 메모 블록
    expect(md).toContain("📝 핵심 메모");
  });

  it("AI 질문·답변을 해당 하이라이트 아래 Q/A로 붙인다", () => {
    const highlights: ExportHighlight[] = [hl({ id: "h1", page: 1, selectedText: "gradient" })];
    const answers: ExportAnswer[] = [
      { id: "an1", highlightId: "h1", question: "왜 중요한가?", answer: "역전파의 핵심입니다.", provider: "anthropic", model: "claude" },
    ];
    const md = exportMarkdown({ title: "Doc", highlights, answers });
    expect(md).toContain("> gradient");
    // AI Q&A — 질문/답변
    expect(md).toContain("왜 중요한가?");
    expect(md).toContain("역전파의 핵심입니다.");
    // 다른 하이라이트의 답변은 섞이지 않는다(연결은 highlightId).
    expect((md.match(/역전파의 핵심입니다\./g) ?? [])).toHaveLength(1);
  });

  it("페이지 오름차순으로 그룹핑한다", () => {
    const md = exportMarkdown({
      title: "Doc",
      highlights: [
        hl({ id: "b", page: 5, selectedText: "later" }),
        hl({ id: "a", page: 2, selectedText: "earlier" }),
      ],
      answers: [],
    });
    expect(md.indexOf("## p.2")).toBeLessThan(md.indexOf("## p.5"));
    expect(md.indexOf("earlier")).toBeLessThan(md.indexOf("later"));
  });

  it("하이라이트가 없으면 헤더만 있는 최소 문서를 낸다(빈 그룹 없음)", () => {
    const md = exportMarkdown({ title: "빈 문서", highlights: [], answers: [] });
    expect(md).toContain("# 빈 문서 — 읽기 노트");
    expect(md).toContain("하이라이트 0개");
    expect(md).not.toContain("## p.");
  });
});
