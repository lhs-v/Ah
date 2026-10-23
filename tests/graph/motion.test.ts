/**
 * 시간·이징 정본(지도 UX 스펙 2026-10-23 §4.1 — src/graph/motion.ts).
 *   시간 표 값 · 움직임 줄이기 → MICRO 외 0(판정 시간 DWELL·IDLE은 그대로) · 이징 끝점·단조 · 단계 페이드(stepFade).
 */
import { describe, it, expect } from "vitest";
import {
  MOTION, motionOf, REPLAY_TOTAL_MS, ORBIT_PERIOD_MS, LONG_PRESS, TOUR_STEP_MIN_MS, TOUR_TICK_MS,
  EASE_STANDARD, EASE_OUT, EASE_IN, EASE_STANDARD_CSS, stepFade, newStepFade,
} from "@/graph/motion";

describe("시간 표(§4.1)", () => {
  it("MICRO 150 · SHORT 300 · MEDIUM 600 · LONG 1200 · DWELL 6000 · IDLE 8000", () => {
    expect(MOTION).toEqual({ MICRO: 150, SHORT: 300, MEDIUM: 600, LONG: 1200, DWELL: 6000, IDLE: 8000 });
  });
  it("표 밖으로 옮겨 온 값 — 리플레이 18s · 공전 60s · 길게 누름 500 · 별자리 간격 하한 40 · 순회 판정 틱 200", () => {
    expect([REPLAY_TOTAL_MS, ORBIT_PERIOD_MS, LONG_PRESS, TOUR_STEP_MIN_MS, TOUR_TICK_MS]).toEqual([18000, 60000, 500, 40, 200]);
  });
  it("평소 motionOf = 표 그대로(복사본)", () => {
    const m = motionOf(false);
    expect(m).toEqual(MOTION);
    expect(m).not.toBe(MOTION);
  });
  it("움직임 줄이기 → MICRO 외 전부 0(페이드만) · 판정 시간 DWELL·IDLE은 그대로", () => {
    expect(motionOf(true)).toEqual({ MICRO: 150, SHORT: 0, MEDIUM: 0, LONG: 0, DWELL: 6000, IDLE: 8000 });
  });
});

describe("이징", () => {
  const curves = { EASE_STANDARD, EASE_OUT, EASE_IN };
  for (const [name, f] of Object.entries(curves)) {
    it(`${name}: 끝점 0·1 · 구간 밖은 잘린다 · 단조 증가`, () => {
      expect(f(0)).toBe(0);
      expect(f(1)).toBe(1);
      expect(f(-0.5)).toBe(0);
      expect(f(1.5)).toBe(1);
      let prev = 0;
      for (let i = 1; i <= 100; i++) {
        const v = f(i / 100);
        expect(v).toBeGreaterThanOrEqual(prev - 1e-6);
        prev = v;
      }
    });
  }
  it("표준 곡선은 앞이 빠르다(감속 — 중간에서 이미 반을 넘는다) · 나감은 앞이 느리다", () => {
    expect(EASE_STANDARD(0.5)).toBeGreaterThan(0.5);
    expect(EASE_OUT(0.5)).toBeGreaterThan(0.5);
    expect(EASE_IN(0.5)).toBeLessThan(0.5);
    expect(EASE_STANDARD_CSS).toBe("cubic-bezier(0.2, 0, 0, 1)");
  });
});

describe("stepFade — 확대 단계·흐림 페이드", () => {
  it("처음(at = −∞)은 즉시 목표값", () => {
    const f = newStepFade();
    expect(stepFade(f, 1, 1000, 300)).toBe(1);
    expect(stepFade(f, 1, 1001, 300)).toBe(1);
  });
  it("처음 바뀌는 것도 즉시(첫 화면이 이미 그 단계) — 그 뒤부터 페이드", () => {
    const f = newStepFade(0);
    expect(stepFade(f, 1, 50, 300)).toBe(1);
    expect(stepFade(f, 0, 50, 300)).toBe(1);
    expect(stepFade(f, 0, 200, 300)).toBeLessThan(1);
  });
  it("목표가 바뀌면 지금 수준에서 dur 동안 다가간다(끝 = 목표)", () => {
    const f = { to: 1, from: 1, at: -1000 }; // 이미 한 번 정착한 상태
    expect(stepFade(f, 0.3, 0, 300)).toBe(1);
    const mid = stepFade(f, 0.3, 150, 300);
    expect(mid).toBeLessThan(1);
    expect(mid).toBeGreaterThan(0.3);
    expect(stepFade(f, 0.3, 300, 300)).toBeCloseTo(0.3, 10);
  });
  it("도중에 목표가 또 바뀌면 그 순간 수준에서 다시 출발(튀지 않는다)", () => {
    const f = { to: 0, from: 0, at: -1000 };
    stepFade(f, 1, 0, 300);
    const at100 = stepFade(f, 1, 100, 300);
    expect(at100).toBeGreaterThan(0);
    expect(at100).toBeLessThan(1);
    expect(stepFade(f, 0, 100, 300)).toBeCloseTo(at100, 10);
  });
  it("dur 0(움직임 줄이기)이면 즉시", () => {
    const f = newStepFade(0);
    stepFade(f, 0, 0, 0);
    expect(stepFade(f, 1, 5, 0)).toBe(1);
  });
});
