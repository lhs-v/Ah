import { describe, it, expect } from "vitest";
import { shouldRunNow, DEFAULT_POLICY } from "@/notes/run-policy";

// F-2 §Task1 — 판단 순수 함수(DB 접근 없음). "언제 깨우나"(OS 틱)와 분리된 "무엇을 할지" 판정.
describe("run-policy/shouldRunNow", () => {
  const at = (h: number) => new Date(2026, 6, 25, h, 0, 0); // 로컬 시각

  it("창 안이면 실행", () => {
    expect(shouldRunNow({ ...DEFAULT_POLICY, windowStartHour: 0, windowEndHour: 8 }, at(3)).run).toBe(true);
  });

  it("창 밖이면 실행하지 않고 이유를 준다", () => {
    const r = shouldRunNow({ ...DEFAULT_POLICY, windowStartHour: 0, windowEndHour: 8 }, at(14));
    expect(r.run).toBe(false);
    expect(r.reason).toContain("시간 창");
  });

  it("자정을 넘는 창(22~6)도 처리", () => {
    const p = { ...DEFAULT_POLICY, windowStartHour: 22, windowEndHour: 6 };
    expect(shouldRunNow(p, at(23)).run).toBe(true);
    expect(shouldRunNow(p, at(2)).run).toBe(true);
    expect(shouldRunNow(p, at(12)).run).toBe(false);
  });

  it("24시간 창(0~0 또는 start==end)은 항상 실행", () => {
    expect(shouldRunNow({ ...DEFAULT_POLICY, windowStartHour: 0, windowEndHour: 0 }, at(14)).run).toBe(true);
  });

  it("enabled=false면 창과 무관하게 미실행", () => {
    expect(shouldRunNow({ ...DEFAULT_POLICY, enabled: false }, at(3)).run).toBe(false);
  });

  it("runNowRequested면 창 밖·비활성이어도 실행(수동 트리거)", () => {
    expect(shouldRunNow({ ...DEFAULT_POLICY, enabled: false, runNowRequested: true }, at(14)).run).toBe(true);
  });
});

// effort 도입 후에도 "아무것도 안 하면 지금과 동일" — 기본값이 CLI 기본(null)임을 못박는다.
describe("run-policy/DEFAULT_POLICY", () => {
  it("effort 기본값은 null(= claude CLI 기본 — 도입 전 동작 그대로)", () => {
    expect(DEFAULT_POLICY.effort).toBeNull();
  });

  it("effort 도입이 다른 기본값을 흔들지 않는다", () => {
    expect(DEFAULT_POLICY).toEqual({
      enabled: true,
      limitPerRun: 10,
      windowStartHour: 0,
      windowEndHour: 8,
      model: null,
      effort: null,
      runNowRequested: false,
    });
  });
});
