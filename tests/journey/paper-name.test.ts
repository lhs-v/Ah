/**
 * 스펙 §4.D "논문 고유 이름으로 보임" 경고의 술어(순수). 규칙은 스펙 문언 그대로 둘이다:
 *   ① slug 토큰(하이픈 분리) **전부**가 제목 토큰 집합에 들어 있다.
 *   ② slug를 이어 붙인 형태가 제목 **첫 토큰**과 같다.
 * 토큰화: 소문자 + 영숫자만 남김(하이픈·콜론·쉼표 제거), 제목은 공백 분리.
 * 이 술어는 **경고일 뿐 차단이 아니다**(카드가 칩 한 줄을 띄우고 체크는 그대로 켜져 있다) —
 * 그래서 규칙을 보수적으로 넓게 잡고, 아래 "의식적 오경보" 케이스를 정직하게 핀한다.
 */
import { describe, it, expect } from "vitest";
import { looksLikePaperName } from "@/journey/paper-name";

const TITANS = "Titans: Learning to Memorize at Test Time";
const DEEPSEEK = "DeepSeek-V3 Technical Report";

describe("looksLikePaperName — 스펙 §4.D 예시 3건", () => {
  it("titans / Titans: … → true(단일 토큰이 제목 토큰에 있다 — 콜론 제거)", () => {
    expect(looksLikePaperName("titans", TITANS)).toBe(true);
  });

  it("test-time-training / Titans: … → false(training이 제목에 없다 — 부분 일치로 넘어가지 않는다)", () => {
    expect(looksLikePaperName("test-time-training", TITANS)).toBe(false);
  });

  it("deepseekmoe / DeepSeek-V3 Technical Report → false(첫 토큰은 deepseekv3다)", () => {
    expect(looksLikePaperName("deepseekmoe", DEEPSEEK)).toBe(false);
  });
});

describe("looksLikePaperName — 규칙 ②(첫 토큰 일치)", () => {
  it("deepseek-v3 / DeepSeek-V3 … → true(하이픈을 지운 제목 첫 토큰과 같다)", () => {
    expect(looksLikePaperName("deepseek-v3", DEEPSEEK)).toBe(true);
  });

  it("technical / DeepSeek-V3 Technical Report → true(규칙 ① — 제목 안의 일반 단어도 경고 대상이다)", () => {
    // 의식적 보수성: 제목에 그대로 든 한 단어 개념은 사람이 한 번 보는 편이 싸다(경고일 뿐).
    expect(looksLikePaperName("technical", DEEPSEEK)).toBe(true);
  });

  it("chain-of-thought / Chain-of-Thought Prompting … → true(의식적 오경보 — 규칙 ②의 대가)", () => {
    // 진짜 개념인데도 제목 첫 단어와 같아 경고가 뜬다. 스펙 문언(§4.D)이 이 규칙이고, 경고는
    // 차단이 아니므로 규칙을 좁히지 않는다. 좁히려면 스펙을 먼저 고친다.
    expect(looksLikePaperName("chain-of-thought", "Chain-of-Thought Prompting Elicits Reasoning in Large Language Models")).toBe(true);
  });

  it("chain-of-thought / 첫 단어가 다른 제목 → false", () => {
    expect(looksLikePaperName("chain-of-thought", "Self-Consistency Improves Reasoning in Language Models")).toBe(false);
  });
});

describe("looksLikePaperName — 경계", () => {
  it("제목 null·빈 제목 → false(판단 근거가 없다 — 경고하지 않는다)", () => {
    expect(looksLikePaperName("titans", null)).toBe(false);
    expect(looksLikePaperName("titans", "   ")).toBe(false);
  });

  it("빈 slug·하이픈뿐인 slug → false", () => {
    expect(looksLikePaperName("", TITANS)).toBe(false);
    expect(looksLikePaperName("---", TITANS)).toBe(false);
  });

  it("대문자 slug가 들어와도 소문자로 비교한다(방어 — slug 규약은 소문자)", () => {
    expect(looksLikePaperName("Titans", TITANS)).toBe(true);
  });

  it("제목 쪽 구두점은 무시한다(쉼표·마침표)", () => {
    expect(looksLikePaperName("gpt-4", "GPT-4, a Large Multimodal Model.")).toBe(true);
  });
});
