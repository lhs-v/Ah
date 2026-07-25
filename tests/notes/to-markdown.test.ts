import { describe, it, expect } from "vitest";
import { noteToMarkdown } from "@/notes/to-markdown";
import { NOTE_SECTIONS, type NoteSections } from "@/notes/types";

function sections(overrides: Partial<Record<string, { md: string; status: "ok" | "insufficient" | "na" }>>): NoteSections {
  const out = {} as NoteSections;
  for (const { key } of NOTE_SECTIONS) {
    const o = overrides[key];
    (out as Record<string, unknown>)[key] = { md: o?.md ?? "", anchors: [], status: o?.status ?? "na" };
  }
  return out;
}

describe("noteToMarkdown", () => {
  it("제목 + ok 섹션을 h1/h2 markdown으로 조립하고 na는 제외한다", () => {
    const md = noteToMarkdown("Youtu-LLM", sections({ background: { md: "from scratch pre-train.", status: "ok" } }));
    expect(md).toContain("# Youtu-LLM");
    expect(md).toContain("## 연구 배경·동기\n\nfrom scratch pre-train.");
    expect(md).not.toContain("## 한계"); // na 섹션 제외
  });

  it("mermaid·표 코드블록을 원문 그대로 보존한다(붙여넣기 렌더용)", () => {
    const fenced = "```mermaid\nflowchart TD\n  A-->B\n```";
    const md = noteToMarkdown("P", sections({ framework: { md: fenced, status: "ok" } }));
    expect(md).toContain(fenced);
  });

  it("insufficient 섹션은 표기와 함께 포함한다", () => {
    const md = noteToMarkdown("P", sections({ limitations: { md: "부분 서술", status: "insufficient" } }));
    expect(md).toContain("## 한계 _(본문 근거 부족)_");
  });

  it("리드 요약(_summary)이 있으면 제목 아래에 넣는다(h1-4 A)", () => {
    const s = sections({ background: { md: "본문.", status: "ok" } });
    (s as Record<string, unknown>)._summary = { md: "이게 무슨 논문인지 요약.", anchors: [] };
    const md = noteToMarkdown("P", s);
    expect(md).toContain("# P\n\n이게 무슨 논문인지 요약.");
  });

  it("구 노트(_summary 없음)는 요약 없이 조립한다(하위호환)", () => {
    const md = noteToMarkdown("P", sections({ background: { md: "본문.", status: "ok" } }));
    expect(md.startsWith("# P\n\n## 연구 배경·동기")).toBe(true);
  });

  // D-1 Task 3: _summary도 11섹션과 같은 status 어휘를 갖게 되어(스키마 대칭) 12키 균일 순회가
  // 가능해졌다 — insufficient 표기를 요약에도 동일하게 낸다(정직 표기가 md 복사본에서도 드러나야 함).
  it("리드 요약이 insufficient면 섹션과 동일한 표기를 붙인다(12키 균일 순회)", () => {
    const s = sections({ background: { md: "본문.", status: "ok" } });
    (s as Record<string, unknown>)._summary = { md: "근거가 부족한 요약.", anchors: [], status: "insufficient" };
    const md = noteToMarkdown("P", s);
    expect(md).toContain("근거가 부족한 요약. _(본문 근거 부족)_");
  });
});
