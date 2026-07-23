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
});
