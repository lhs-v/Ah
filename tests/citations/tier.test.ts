import { describe, it, expect } from "vitest";
import { decideTier, computeTriangleImplied, verdictApplies, MENTION_STRONG_COUNT, JUDGE_APPLY_CONFIDENCE } from "@/citations/tier";
import type { Section } from "@/citations/structure";

const base = { influential: false, intents: [] as string[], mentionCount: 0, sections: [] as Section[], triangleImplied: false };

describe("decideTier — 하중/명목 판정식 (§2.4)", () => {
  it("isInfluential 단독으로 하중 (grade 1)", () => {
    expect(decideTier({ ...base, influential: true })).toMatchObject({ tier: "load", grade: 1, needsLlm: false });
  });
  it("methodology intent로 하중", () => {
    expect(decideTier({ ...base, intents: ["methodology", "background"] }).tier).toBe("load");
  });
  it("멘션 강함: 방법 섹션 등장 또는 횟수≥임계", () => {
    expect(decideTier({ ...base, mentionCount: 1, sections: ["method"] }).tier).toBe("load");
    expect(decideTier({ ...base, mentionCount: MENTION_STRONG_COUNT, sections: ["intro"] }).tier).toBe("load");
  });
  it("신호 3개 전부면 grade 3", () => {
    const r = decideTier({ influential: true, intents: ["methodology"], mentionCount: 5, sections: ["method"], triangleImplied: true });
    expect(r).toMatchObject({ tier: "load", grade: 3 });
  });
  it("삼각형 할인은 이중 조건 — 빗변이어도 신호 있으면 하중 유지", () => {
    expect(decideTier({ ...base, influential: true, triangleImplied: true }).tier).toBe("load");
  });
  it("빗변 + 신호 전무 = 명목 확정(LLM 불필요 — 구조·증거 모두 부정)", () => {
    expect(decideTier({ ...base, triangleImplied: true })).toMatchObject({ tier: "nominal", needsLlm: false });
  });
  it("빗변 아님 + 신호 전무 + 멘션 증거도 없음 = 명목이되 회색지대 표시", () => {
    expect(decideTier(base)).toMatchObject({ tier: "nominal", needsLlm: true });
  });

  // 2026-09-24 명목 긍정 증거 2갈래(사용자 결정) — 하중 신호 전무일 때만.
  it("S2 intent background(하중 신호 없음) = 명목 확정(methodology→load의 대칭)", () => {
    expect(decideTier({ ...base, intents: ["background"] })).toMatchObject({ tier: "nominal", grade: 0, needsLlm: false });
  });
  it("언급이 intro·related 절에만 있으면 명목 확정 — 횟수(1~2)는 무관", () => {
    expect(decideTier({ ...base, mentionCount: 1, sections: ["intro"] })).toMatchObject({ tier: "nominal", needsLlm: false });
    expect(decideTier({ ...base, mentionCount: 2, sections: ["intro", "related"] })).toMatchObject({ tier: "nominal", needsLlm: false });
  });
  it("other 절 언급은 미지라 회색지대 유지 · background여도 하중 신호가 있으면 load", () => {
    expect(decideTier({ ...base, mentionCount: 1, sections: ["other"] })).toMatchObject({ tier: "nominal", needsLlm: true });
    expect(decideTier({ ...base, mentionCount: 1, sections: ["intro", "other"] }).needsLlm).toBe(true);
    expect(decideTier({ ...base, intents: ["background"], influential: true }).tier).toBe("load");
  });
});

describe("verdictApplies — LLM 판정 적용 규칙(judgeBatch·rebuild 공용)", () => {
  it("nominal은 확신 무관 적용, load는 문턱(0.7) 이상만", () => {
    expect(verdictApplies({ tier: "nominal", confidence: 0.3 })).toBe(true);
    expect(verdictApplies({ tier: "load", confidence: 0.69 })).toBe(false);
    expect(verdictApplies({ tier: "load", confidence: JUDGE_APPLY_CONFIDENCE })).toBe(true);
    expect(verdictApplies({ tier: "load", confidence: NaN })).toBe(false);
  });
});

describe("computeTriangleImplied", () => {
  it("A→C가 A→B→C로 도달 가능하면 빗변", () => {
    const pairs = [["A", "B"], ["B", "C"], ["A", "C"]] as [string, string][];
    const tri = computeTriangleImplied(pairs);
    expect(tri.has("A|C")).toBe(true);
    expect(tri.has("A|B")).toBe(false);
  });
  it("self-loop(A→A)는 빗변 오탐을 만들지 않는다", () => {
    const tri = computeTriangleImplied([["A", "A"], ["A", "B"]] as [string, string][]);
    expect(tri.has("A|B")).toBe(false);
  });
});
