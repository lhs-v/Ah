/**
 * T9 §7.7 — 논문 하나를 시작할 때 읽는 설정 스냅샷. 데몬은 오래 사는 프로세스라 "회차 초 1회"가
 * "며칠 전 값"이 된다. note·suggest 두 호출이 **같은 객체**를 쓰는 것이 요점이다(한 논문의 노트와
 * 제안이 서로 다른 모델로 만들어지면 provenance가 거짓이 된다).
 */
import { describe, it, expect } from "vitest";
import { runOptsFromPolicy } from "@/notes/run-opts";
import { DEFAULT_POLICY } from "@/notes/run-policy";

describe("runOptsFromPolicy", () => {
  it("정책의 다섯 값만 뽑는다(예산·시간 창·runNowRequested는 LLM 호출과 무관)", () => {
    expect(runOptsFromPolicy(DEFAULT_POLICY)).toEqual({
      provider: "claude", fallback: true, model: null, codexModel: null, effort: null,
    });
  });

  it("정책이 바뀌면 스냅샷도 바뀐다", () => {
    expect(runOptsFromPolicy({
      ...DEFAULT_POLICY, provider: "codex", fallback: false, model: "sonnet", codexModel: "gpt-6-astra", effort: "high",
    })).toEqual({ provider: "codex", fallback: false, model: "sonnet", codexModel: "gpt-6-astra", effort: "high" });
  });

  it("호출마다 새 객체다(공유 참조를 뒤에서 고쳐 두 호출이 갈라지지 않게)", () => {
    expect(runOptsFromPolicy(DEFAULT_POLICY)).not.toBe(runOptsFromPolicy(DEFAULT_POLICY));
  });
});
