import { describe, it, expect } from "vitest";
import { INSTITUTION_MAX_DEPTH } from "@/db/schema";
import {
  preprocessAffiliation, matchSeed, classifyRaw, SEED_INSTITUTIONS, SEED_ALIASES,
} from "@/institutions/normalize";

// ---------------------------------------------------------------------------
// §4 preprocessAffiliation — 비교 키(저장하지 않는다)
// ---------------------------------------------------------------------------
describe("preprocessAffiliation — 비교 키", () => {
  it("trim·연속 공백 접기·소문자", () => {
    expect(preprocessAffiliation("  Google   DeepMind  ")).toBe("google deepmind");
    expect(preprocessAffiliation("OpenAI")).toBe("openai");
  });
  it("괄호 속 내용 제거 — ① current_affiliation의 직위·기간", () => {
    expect(preprocessAffiliation("Google DeepMind (Research Scientist, 2024~)")).toBe("google deepmind");
    expect(preprocessAffiliation("Meta AI (FAIR)")).toBe("meta ai");
    expect(preprocessAffiliation("Anthropic [SF]")).toBe("anthropic");
    // 닫히지 않은 괄호(잘린 LLM 자유 문장)도 끝까지 버린다
    expect(preprocessAffiliation("Microsoft Research (Senior Researcher")).toBe("microsoft research");
  });
  it("법인 접미 제거 — 꼬리 토큰만, 반복", () => {
    expect(preprocessAffiliation("Google, Inc.")).toBe("google");
    expect(preprocessAffiliation("Anthropic PBC")).toBe("anthropic");
    expect(preprocessAffiliation("Meta Platforms, Inc")).toBe("meta platforms");
    expect(preprocessAffiliation("Moonshot AI Co., Ltd.")).toBe("moonshot ai");
    expect(preprocessAffiliation("Mistral AI SAS")).toBe("mistral ai");
  });
  it("구두점 통일 — &→and · 그 외 비영숫자는 공백 · 숫자 보존", () => {
    expect(preprocessAffiliation("Hugging-Face")).toBe("hugging face");
    expect(preprocessAffiliation("University of California, Berkeley")).toBe("university of california berkeley");
    expect(preprocessAffiliation("Science & Technology")).toBe("science and technology");
    expect(preprocessAffiliation("AI2")).toBe("ai2");
  });
  it("빈손 입력·기호만 있는 입력은 빈 문자열", () => {
    expect(preprocessAffiliation("   ")).toBe("");
    expect(preprocessAffiliation("—")).toBe("");
    // 접미만 남는 경우는 비우지 않는다(마지막 한 토큰은 지키고 pending으로 흘린다)
    expect(preprocessAffiliation("Inc.")).toBe("inc");
  });
});

// ---------------------------------------------------------------------------
// §2 실측 표기 전수 — 씨앗표가 세 층(①③④)에서 실제로 본 표기를 전부 덮는가
// ---------------------------------------------------------------------------
const OBSERVED: readonly [string, string][] = [
  ["Google", "google"],
  ["Google Research", "google-research"],
  ["Google Brain", "google-brain"],
  ["DeepMind", "google-deepmind"],
  ["Google DeepMind", "google-deepmind"],
  ["Meta", "meta"],
  ["Meta AI", "meta-ai"],
  ["Facebook AI Research", "meta-ai"],
  ["Facebook", "meta"],
  ["Meta Superintelligence Labs", "meta-superintelligence-labs"],
  ["Allen Institute for AI", "ai2"],
  ["Allen Institute for Artificial Intelligence", "ai2"],
  ["AI2", "ai2"],
  ["OpenAI", "openai"],
  ["Anthropic", "anthropic"],
  ["Microsoft", "microsoft"],
  ["Microsoft AI", "microsoft-ai"],
  ["Microsoft Research", "microsoft-research"],
  ["Mistral AI", "mistral-ai"],
  ["Mistral", "mistral-ai"],
  ["Stanford University", "stanford-university"],
  ["Stanford", "stanford-university"],
  ["University of Washington", "university-of-washington"],
  ["Tsinghua University", "tsinghua-university"],
  ["Inflection AI", "inflection-ai"],
  ["NVIDIA", "nvidia"],
  ["Alibaba", "alibaba"],
  ["Moonshot AI", "moonshot-ai"],
  ["Moonshot", "moonshot-ai"],
  ["DeepSeek", "deepseek"],
  ["Hugging Face", "hugging-face"],
  ["Cohere", "cohere"],
  ["Ideogram", "ideogram"],
  ["Reflection AI", "reflection-ai"],
  ["University of Toronto", "university-of-toronto"],
  ["Harvard University", "harvard-university"],
  ["UC Berkeley", "uc-berkeley"],
  ["MIT", "mit"],
  ["CMU", "carnegie-mellon-university"],
  ["Carnegie Mellon University", "carnegie-mellon-university"],
];

describe("matchSeed — §2 실측 표기 40개", () => {
  it.each(OBSERVED)("%s → %s", (raw, slug) => {
    expect(matchSeed(preprocessAffiliation(raw))).toBe(slug);
  });
});

// ---------------------------------------------------------------------------
// 토큰 일치 규칙 — 양성/음성(부분 문자열 금지)
// ---------------------------------------------------------------------------
describe("matchSeed — 토큰 차 ≤ 1 양성", () => {
  it("긴 표기의 꼬리 한 토큰은 흡수한다", () => {
    expect(matchSeed(preprocessAffiliation("Google DeepMind London"))).toBe("google-deepmind");
    expect(matchSeed(preprocessAffiliation("DeepMind London"))).toBe("google-deepmind");
    expect(matchSeed(preprocessAffiliation("Meta AI Research"))).toBe("meta-ai");
    expect(matchSeed(preprocessAffiliation("Facebook AI"))).toBe("meta");
    expect(matchSeed(preprocessAffiliation("MIT CSAIL"))).toBe("mit");
    expect(matchSeed(preprocessAffiliation("Microsoft Research Asia"))).toBe("microsoft-research");
    expect(matchSeed(preprocessAffiliation("Tsinghua University, Beijing"))).toBe("tsinghua-university");
    expect(matchSeed(preprocessAffiliation("Alibaba Group Holding"))).toBe("alibaba");
  });
  it("토큰이 더 많은 씨앗이 이긴다 — 순서 의존(deepmind→google) 없이", () => {
    expect(matchSeed("google deepmind")).toBe("google-deepmind"); // "google"(1)·"deepmind"(1)이 아니라 (2)
    expect(matchSeed("google brain")).toBe("google-brain");       // 흡수처 해소는 T3 loadAliasMap
    expect(matchSeed("carnegie mellon university")).toBe("carnegie-mellon-university");
  });
});

describe("matchSeed — 음성(부분 문자열 함정)", () => {
  it("씨앗 키가 토큰으로 서 있지 않으면 접지 않는다", () => {
    expect(matchSeed(preprocessAffiliation("Metabolic Institute"))).toBeNull();   // includes("meta") 함정
    expect(matchSeed(preprocessAffiliation("Committees"))).toBeNull();            // \bmit\b 대체
    expect(matchSeed(preprocessAffiliation("Googleplex"))).toBeNull();
    expect(matchSeed(preprocessAffiliation("Meta-Analysis Group"))).toBeNull();   // 하이픈 분해 뒤에도 토큰 차 2
  });
  it("토큰 차 2 이상은 조용히 접지 않고 pending으로 흘린다", () => {
    expect(matchSeed(preprocessAffiliation("CMU Language Technologies"))).toBeNull();
    expect(matchSeed(preprocessAffiliation("Cohere For AI"))).toBeNull();
    expect(matchSeed(preprocessAffiliation("Independent Researcher"))).toBeNull();
    expect(matchSeed("")).toBeNull();
  });
  it("동점(같은 토큰 수, 다른 기관)은 null — 규칙이 임의로 고르지 않는다", () => {
    // "microsoft ai"(2)와 "microsoft research"(2)가 동시에 걸린다 → 승격 버킷으로
    expect(matchSeed(preprocessAffiliation("Microsoft AI Research"))).toBeNull();
  });
});
