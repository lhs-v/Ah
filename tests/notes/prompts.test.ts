import { describe, it, expect } from "vitest";
import { buildPassAPrompt, buildPassBPrompt, PROMPT_VERSION } from "@/notes/prompts";

describe("prompts", () => {
  it("PROMPT_VERSION은 h1-4(재생성 판정 트리거)", () => {
    expect(PROMPT_VERSION).toBe("h1-4");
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
  it("Pass A(h1-4): 리드 요약·표 원본번호·화자 구분·데이터셋 정형화 지시가 들어간다", () => {
    const p = buildPassAPrompt({ title: "T", context: "c", fact: { neighbors: [] } });
    // A: summary 리드 요약 지시 + 출력 형식에 summary 필드
    expect(p).toContain("summary");
    expect(p).toContain("2~5줄");
    // E: 표 원본 번호 명시 + 캡션 앵커
    expect(p).toContain("Table 5 (원문)");
    // G: 화자 구분(정리자 해석 마커)
    expect(p).toContain("(정리자 해석)");
    // I: 데이터셋·지표 정형화(markdown 표)
    expect(p).toContain("데이터셋");
    expect(p).toContain("지표");
  });
  it("Pass B: 체계 목록·거절 피드·제안 JSON 형식이 들어간다", () => {
    const p = buildPassBPrompt({
      title: "Scaling Laws",
      signals: { concepts: ["scaling law"], methods: [], problems: [] },
      sectionsDigest: "핵심 문제: 장문 일반화",
      system: {
        areas: [{ slug: "lm", name: "NLP·LLM" }],
        taskSlugs: ["language-modelling"],
        conceptSlugs: ["attention"],
        rejectedRecent: [{ kind: "note_area_suggest", slug: "vision" }],
        linkedTaskSlugs: [],
        linkedConceptSlugs: [],
      },
    });
    for (const s of ["lm", "language-modelling", "attention", "vision", "재상정하지", "areaSuggest"]) expect(p).toContain(s);
  });
  it("Pass B(A-2·§1): 이미 연결된 task/concept 목록을 '재제안 금지' 문구로 주입한다", () => {
    const p = buildPassBPrompt({
      title: "Scaling Laws",
      signals: { concepts: [], methods: [], problems: [] },
      sectionsDigest: "d",
      system: {
        areas: [], taskSlugs: ["t-new"], conceptSlugs: ["c-new"], rejectedRecent: [],
        linkedTaskSlugs: ["t-linked"], linkedConceptSlugs: ["c-linked"],
      },
    });
    expect(p).toContain("재제안 금지");
    expect(p).toContain("t-linked");
    expect(p).toContain("c-linked");
  });
});
