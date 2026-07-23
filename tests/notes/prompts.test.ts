import { describe, it, expect } from "vitest";
import { buildPassAPrompt, buildPassBPrompt, PROMPT_VERSION } from "@/notes/prompts";

describe("prompts", () => {
  it("PROMPT_VERSION은 h1- 접두 문자열", () => {
    expect(PROMPT_VERSION.startsWith("h1-")).toBe(true);
  });
  it("Pass A: 용어 보존·JSON-only·섹션 키·원문·이웃이 프롬프트에 들어간다", () => {
    const p = buildPassAPrompt({
      title: "Scaling Laws",
      context: "본문본문",
      fact: { neighbors: [{ title: "GPT-3", year: "2020-05", relation: "cited_by" }] },
    });
    for (const s of ["연구 용어", "JSON", "background", "limitations", "본문본문", "GPT-3", "cited_by"])
      expect(p).toContain(s);
    expect(p).toContain("본문에 없으면"); // 날조 금지 지시(§2)
  });
  it("Pass B: 체계 목록·거절 피드·제안 JSON 형식이 들어간다", () => {
    const p = buildPassBPrompt({
      title: "Scaling Laws",
      signals: { concepts: ["scaling law"], methods: [], problems: [] },
      sectionsDigest: "핵심 문제: 장문 일반화",
      system: { areas: [{ slug: "lm", name: "NLP·LLM" }], taskSlugs: ["language-modelling"], conceptSlugs: ["attention"], rejectedRecent: [{ kind: "note_area_suggest", slug: "vision" }] },
    });
    for (const s of ["lm", "language-modelling", "attention", "vision", "재상정하지", "areaSuggest"]) expect(p).toContain(s);
  });
});
