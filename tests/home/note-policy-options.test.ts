/**
 * /status 정책 폼의 공급자·codex 모델 select 옵션이 스키마 어휘와 갈라지지 않는지 잡는다
 * (LLM 공급자 이중화 설계 §3).
 *
 * 왜 테스트가 필요한가. note-policy.tsx는 클라이언트 컴포넌트라 `@/db/schema`의 **값**을 import
 * 하면 drizzle이 브라우저 번들에 실린다(policy-client.ts 주석과 같은 관례). 그래서 옵션 목록은
 * 화면에 손으로 적을 수밖에 없고, 그 순간 어휘가 두 군데로 갈라진다 — 스키마에 모델을 하나 더해도
 * 화면 select에는 안 나타나고 tsc는 아무 말도 하지 않는다. 그 이중화를 여기서 집합 비교로 묶는다
 * (테스트는 node 환경이라 값 import가 자유롭다).
 */
import { describe, it, expect } from "vitest";
import { CODEX_MODELS, LLM_PROVIDERS } from "@/db/schema";
import { CODEX_MODEL_OPTIONS, PROVIDER_OPTIONS, RUN_NOW_HINT, runNowHelpText } from "@/app/status/note-policy";

describe("note-policy 화면 옵션 ↔ 스키마 어휘", () => {
  it("PROVIDER_OPTIONS의 value 집합은 LLM_PROVIDERS와 같다", () => {
    expect(PROVIDER_OPTIONS.map((o) => o.value)).toEqual([...LLM_PROVIDERS]);
  });

  it("CODEX_MODEL_OPTIONS의 비어있지 않은 value 집합은 CODEX_MODELS와 같다", () => {
    expect(CODEX_MODEL_OPTIONS.map((o) => o.value).filter(Boolean)).toEqual([...CODEX_MODELS]);
  });

  it('codex 모델 select의 첫 항목은 ""(= null → CLI 기본) 하나뿐이다', () => {
    expect(CODEX_MODEL_OPTIONS[0].value).toBe("");
    expect(CODEX_MODEL_OPTIONS.filter((o) => o.value === "")).toHaveLength(1);
  });
});

/**
 * "지금 실행" 문구(§7.10) — 러너가 상주 데몬이 되면서(T9) 실제로 즉시 실행된다. 문구는 여기서
 * 먼저 고친다: 화면이 "최대 60분"이라고 말하는 동안 사람은 버튼을 누르고도 기다리지 않는다.
 * 옵션 배열과 같은 이유로 여기 있다 — 화면 문자열은 tsc가 지키지 못한다.
 */
describe("note-policy 실행 문구", () => {
  it("'즉시'라고 말하고 '60분'은 더 말하지 않는다", () => {
    expect(RUN_NOW_HINT).toContain("즉시");
    expect(RUN_NOW_HINT).not.toContain("60분");
  });

  // 안내문에 실리는 것은 상수가 아니라 **파생 문자열**이다 — 상수만 보는 위 핀은 어미를 한 글자
  // 잘못 떼어도("…즉시 1회 실행라는 요청입니다") 통과한다(리뷰 실측). 결과 문장을 직접 본다.
  it("안내문 파생은 어미를 관형형으로 바꾼다 — 'ㅎ'를 삼키지 않는다", () => {
    expect(runNowHelpText()).toContain("실행하라는 요청입니다");
    expect(runNowHelpText()).not.toContain("실행라는");
    expect(runNowHelpText()).toContain("즉시");
  });

  // T9 — 상수 끝에 괄호 보충이 붙으면서 파생 정규식이 서술어를 문장 끝에서만 찾으면 안 되게 됐다.
  // 안 맞으면 replace가 통째로 빗나가 "…실행합니다(…)"가 그대로 남는다(위 핀도 함께 빨개지지만,
  // 이 핀은 **괄호가 살아남는가**까지 본다 — 어미만 고치고 보충을 잃는 수정을 막는다).
  it("괄호 보충이 붙어도 서술어를 바꾸고 보충을 잃지 않는다(데몬 문구 — §7.10)", () => {
    expect(runNowHelpText()).toBe("시간 창을 무시하고 즉시 1회 실행하라는 요청입니다(데몬이 떠 있으면 바로 시작)");
    expect(RUN_NOW_HINT).toContain("데몬");
  });
});
