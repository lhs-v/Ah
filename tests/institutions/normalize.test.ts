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
