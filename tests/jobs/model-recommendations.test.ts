/**
 * 모델 추천표(호출 종류 설계 §5.1) — src/jobs/model-recommendations.json의 어휘·근거 짜임 핀 + recommendationFor.
 *
 * 왜 핀하나: 이 표는 해석 순서의 셋째 층이다(종류 칸 → 집 잡 칸 → 추천표 → 전역 칸). 추천 모델이 공급자 어휘 밖이면 해석기가 그 층을
 * 건너뛰고 화면에 알린다 — 그런 값이 표에 들어와 있으면 비교로 고른 값이 조용히 효력을 잃는다.
 * 값을 한 칸씩 전부 핀하지는 않는다: 표는 모델 비교의 결과를 싣고 사람이 손으로 맞추지 않는다(§5.1) — 다시 비교할 때마다 테스트를 손으로
 * 고치게 된다. 그래서 어느 표에서나 참이어야 하는 것(어휘 · 근거가 갖춰짐 · 없는 칸은 null)과 설계 §5.1 표의 대표 값만 핀한다.
 */
import { describe, it, expect } from "vitest";
import { isCallKindId } from "@/jobs/call-kind-ids";
import { PROVIDER_VOCAB, type LlmProvider } from "@/jobs/llm-vocab";
import { RECOMMENDATIONS, recommendationFor, recommendedFallback, recommendedPrimary, type ModelRecommendations } from "@/jobs/model-recommendations";

describe("모델 추천표", () => {
  it("모든 추천은 그 공급자 어휘 안이다", () => {
    for (const [k, byP] of Object.entries(RECOMMENDATIONS.kinds)) {
      expect(isCallKindId(k)).toBe(true);
      for (const [p, s] of Object.entries(byP!)) {
        expect(PROVIDER_VOCAB[p as LlmProvider].models).toContain(s!.model);
        expect(PROVIDER_VOCAB[p as LlmProvider].efforts).toContain(s!.effort);
        expect(s!.why.length).toBeGreaterThan(0);
      }
    }
  });

  it("근거가 갖춰져 있다 — 추천한 모델은 비교한 목록 안이고, claude 별칭마다 비교 때 실제로 답한 모델 id가 적혀 있다", () => {
    for (const [k, byP] of Object.entries(RECOMMENDATIONS.kinds)) {
      for (const [p, s] of Object.entries(byP!)) {
        expect(RECOMMENDATIONS.compared[p as LlmProvider], `${k} · ${p}`).toContain(s!.model);
        if (p === "claude") expect(RECOMMENDATIONS.answeredIds.claude, `${k} · ${s!.model}`).toHaveProperty(s!.model, expect.stringMatching(/^claude-/));
      }
    }
  });

  it("설계 §5.1 표와 같다", () => {
    expect(recommendationFor("institution-promote", "codex")).toMatchObject({ model: "gpt-6.1-terra", effort: "low" });
    expect(recommendationFor("institution-promote", "claude")).toMatchObject({ model: "sonnet", effort: "high" });
    expect(recommendationFor("concept-sections", "claude")).toMatchObject({ model: "opus", effort: "medium" });
    expect(recommendationFor("citation-verify", "codex")).toMatchObject({ model: "gpt-6.2-astra", effort: "low" });
    expect(recommendationFor("institution-profile", "codex")).toBeNull();
    expect(RECOMMENDATIONS.comparedAt).toBe("2026-12-05");
  });

  it("기관 프로필 쓰기는 재지 못해 추천이 없다 — 어느 공급자도 null(전역 칸을 따른다)", () => {
    expect(recommendationFor("institution-profile", "codex")).toBeNull();
    expect(recommendationFor("institution-profile", "claude")).toBeNull();
    expect(Object.keys(RECOMMENDATIONS.kinds)).not.toContain("institution-profile");
  });
});

// 설계 §13.3 — 추천표가 주 공급자를 정하는 것은 agy 하나다(사용자 2026-12-09 "일단 7종류만 옮겨줘" · 저자 신원은 codex에 둠).
describe("추천 주 공급자", () => {
  it("일곱 종류가 agy다 — 실린 곳 · 실린 해 · 표기 묶기 · 벤치마크 · 첫 쪽 · 인용 쌍 · 다른 접근", () => {
    expect(Object.fromEntries(Object.entries(RECOMMENDATIONS.primary))).toEqual({
      "venue-place": "agy", "venue-year": "agy", "institution-promote": "agy", "benchmark-verify": "agy",
      "first-page": "agy", "citation-verify": "agy", "recommend-approach": "agy",
    });
  });
  it("옮기지 않은 종류는 null — 전역 주 공급자를 따른다", () => {
    for (const k of ["note", "suggest", "concept-sections", "author-identity", "author-affiliation", "institution-profile", "curate"] as const) {
      expect(recommendedPrimary(k), k).toBeNull();
    }
    expect(recommendedPrimary("venue-place")).toBe("agy");
  });
  it("추천 주 공급자인 종류는 그 공급자 칸이 있다 — 칸이 비면 CLI 기본으로 돈다", () => {
    for (const [k, p] of Object.entries(RECOMMENDATIONS.primary)) {
      expect(RECOMMENDATIONS.kinds[k as keyof typeof RECOMMENDATIONS.kinds]?.[p!], `${k} · ${p}`).toBeDefined();
    }
  });
  it("설계 §13.1 표와 같다", () => {
    expect(recommendationFor("venue-place", "agy")).toMatchObject({ model: "gemini-4-neon", effort: "medium" });
    expect(recommendationFor("venue-year", "agy")).toMatchObject({ model: "gemini-4-neon", effort: "medium" });
    expect(recommendationFor("institution-promote", "agy")).toMatchObject({ model: "gemini-4-neon", effort: "medium" });
    expect(recommendationFor("benchmark-verify", "agy")).toMatchObject({ model: "gemini-4-neon", effort: "medium" });
    expect(recommendationFor("citation-verify", "agy")).toMatchObject({ model: "gemini-4-neon", effort: "low" });
    expect(recommendationFor("first-page", "agy")).toMatchObject({ model: "gemini-4-hydrogen", effort: "low" });
    expect(recommendationFor("recommend-approach", "agy")).toMatchObject({ model: "gemini-4-hydrogen", effort: "low" });
    expect(recommendationFor("author-identity", "agy")).toBeNull();
    // 폴백 칸은 지금 주 모델 그대로다
    expect(recommendationFor("venue-place", "codex")).toMatchObject({ model: "gpt-6.1-terra", effort: "low" });
  });
  it("recs를 넘기면 그 표를 읽는다 — primary가 없는 표는 늘 null", () => {
    const fixture: ModelRecommendations = {
      comparedAt: "2026-01-01", report: "시험용", compared: { claude: [], codex: [], agy: [] }, answeredIds: { claude: {} }, kinds: {}, primary: { curate: "agy" },
    };
    expect(recommendedPrimary("curate", fixture)).toBe("agy");
    expect(recommendedPrimary("note", fixture)).toBeNull();
    expect(recommendedPrimary("curate", { ...fixture, primary: {} })).toBeNull();
  });
});

// 2026-12-09 사용자 "SW 아키텍처 혹은 시스템적으로는 동일 선상에 두는 것이 좋지 않은가?" — 폴백 짝(agy → codex)은 코드 안의 표가 아니라 추천표가 적는다.
describe("추천 폴백 공급자", () => {
  it("추천 주 공급자를 둔 종류는 폴백 공급자도 적혀 있다 — 지금 일곱 종류 모두 codex(지금 주 모델) · 주와 다르고 그 공급자 칸이 있다", () => {
    const fallback = RECOMMENDATIONS.fallback ?? {};
    expect(Object.keys(fallback).sort()).toEqual(Object.keys(RECOMMENDATIONS.primary).sort());
    for (const [k, p] of Object.entries(fallback)) {
      const kind = k as keyof typeof RECOMMENDATIONS.kinds;
      expect(p, k).toBe("codex");
      expect(p, k).not.toBe(RECOMMENDATIONS.primary[kind]);
      expect(RECOMMENDATIONS.kinds[kind]?.[p!], `${k} · ${p}`).toBeDefined();
      expect(recommendedFallback(kind), k).toBe("codex");
    }
    expect(recommendedFallback("note")).toBeNull();
  });
  it("recs를 넘기면 그 표를 읽는다 — fallback이 없는 표는 늘 null", () => {
    const fixture: ModelRecommendations = {
      comparedAt: "2026-01-01", report: "시험용", compared: { claude: [], codex: [], agy: [] }, answeredIds: { claude: {} }, kinds: {},
      primary: { curate: "agy" }, fallback: { curate: "claude" },
    };
    expect(recommendedFallback("curate", fixture)).toBe("claude");
    expect(recommendedFallback("note", fixture)).toBeNull();
    expect(recommendedFallback("curate", { ...fixture, fallback: undefined })).toBeNull();
  });
});

describe("recommendationFor", () => {
  it("recs를 넘기면 그 표를 읽는다 — 종류 줄이 없거나 그 공급자 칸이 없으면 null", () => {
    const fixture: ModelRecommendations = {
      comparedAt: "2026-01-01", report: "시험용", compared: { claude: ["opus"], codex: [], agy: [] }, answeredIds: { claude: { opus: "claude-opus-x" } },
      kinds: { note: { claude: { model: "opus", effort: "max", why: "시험용 근거" } } }, primary: {},
    };
    expect(recommendationFor("note", "claude", fixture)).toEqual({ model: "opus", effort: "max", why: "시험용 근거" });
    expect(recommendationFor("note", "codex", fixture)).toBeNull(); // 그 종류 줄은 있고 그 공급자 칸만 없다
    expect(recommendationFor("curate", "claude", fixture)).toBeNull(); // 그 종류 줄이 없다
  });
});
