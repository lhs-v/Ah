/**
 * 별 떨림·글린트(src/graph/scintillation.ts — 별 빛 정식): 코어 알파 범위(0.85~1.0 · 별자리 0.75~1.0) · 비주기성(세 주기가 서로 다른 범위) ·
 * 글린트 20% 선택의 결정론 · 움직임 줄이기면 상수(STILL).
 */
import { describe, it, expect } from "vitest";
import { scintOf, scintAt, glints, twinkleOf, twinkleAt, STILL } from "@/graph/scintillation";
import {
  TWINKLE_A_MIN_MS, TWINKLE_A_MAX_MS, TWINKLE_B_MIN_MS, TWINKLE_B_MAX_MS, TWINKLE_C_MIN_MS, TWINKLE_C_MAX_MS,
  GLINT_MIN_MS, GLINT_MAX_MS, GLINT_CST_MIN_MS, GLINT_CST_MAX_MS, GLINT_MS,
} from "@/graph/motion";
import { LIGHT_GLINT_SHARE } from "@/graph/fx-scale";

const ids = Array.from({ length: 400 }, (_, i) => `paper-${i}-${(i * 7919) % 1000}`);
const times = Array.from({ length: 60 }, (_, i) => i * 997);

describe("떨림 범위", () => {
  it("코어 알파 — 별 0.85~1.0 · 별자리 별 0.75~1.0(글린트 포함, 1을 넘지 않는다)", () => {
    for (const id of ids.slice(0, 80)) {
      for (const inside of [false, true]) {
        const sc = scintOf(id, inside);
        const lo = inside ? 0.75 : 0.85;
        for (const t of times) {
          const tw = twinkleAt(sc, t, inside, false);
          expect(tw.coreA, `${id} inside=${inside} t=${t}`).toBeGreaterThanOrEqual(lo - 1e-9);
          expect(tw.coreA).toBeLessThanOrEqual(1 + 1e-9);
        }
      }
    }
  });
  it("양 끝 — s = −1이면 하한, s = 1이면 1 · ② 상한 = 1/(1 + 진폭)이라 배율을 곱해도 1을 넘지 않는다(글린트 없을 때)", () => {
    expect(twinkleOf(-1, 0, false).coreA).toBeCloseTo(0.85, 10);
    expect(twinkleOf(1, 0, false).coreA).toBeCloseTo(1, 10);
    expect(twinkleOf(-1, 0, true).coreA).toBeCloseTo(0.75, 10);
    for (const inside of [false, true]) {
      const hi = twinkleOf(1, 0, inside);
      expect(hi.midCap * hi.midMul).toBeCloseTo(1, 10);
    }
  });
  it("글린트 g = 1이면 코어 알파 1 · ② 알파 ×1.5 · ② 반지름 ×1.15 · g = 0이면 반지름 그대로", () => {
    const g1 = twinkleOf(0, 1, false), g0 = twinkleOf(0, 0, false);
    expect(g1.coreA).toBeCloseTo(1, 10);
    expect(g1.midMul / g0.midMul).toBeCloseTo(1.5, 10);
    expect(g1.midRMul).toBeCloseTo(1.15, 10);
    expect(g0.midRMul).toBe(1);
  });
  it("s ∈ [−1, 1] · g ∈ [0, 1]", () => {
    for (const id of ids.slice(0, 40)) {
      const sc = scintOf(id, false);
      for (const t of times) {
        const { s, g } = scintAt(sc, t);
        expect(Math.abs(s)).toBeLessThanOrEqual(1);
        expect(g).toBeGreaterThanOrEqual(0);
        expect(g).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("비주기성 — 세 주기가 서로 겹치지 않는 범위에서 하나씩", () => {
  it("주기 셋은 각자 범위 안 · 범위가 겹치지 않으니 서로 다르다 · 별마다 다르다", () => {
    expect(TWINKLE_A_MAX_MS).toBeLessThan(TWINKLE_B_MIN_MS);
    expect(TWINKLE_B_MAX_MS).toBeLessThan(TWINKLE_C_MIN_MS);
    const firsts = new Set<number>();
    for (const id of ids) {
      const [a, b, c] = scintOf(id, false).periods;
      expect(a).toBeGreaterThanOrEqual(TWINKLE_A_MIN_MS); expect(a).toBeLessThanOrEqual(TWINKLE_A_MAX_MS);
      expect(b).toBeGreaterThanOrEqual(TWINKLE_B_MIN_MS); expect(b).toBeLessThanOrEqual(TWINKLE_B_MAX_MS);
      expect(c).toBeGreaterThanOrEqual(TWINKLE_C_MIN_MS); expect(c).toBeLessThanOrEqual(TWINKLE_C_MAX_MS);
      expect(new Set([a, b, c]).size).toBe(3);
      firsts.add(Math.round(a));
    }
    expect(firsts.size).toBeGreaterThan(ids.length / 2); // 별마다 리듬이 갈린다(같이 깜박이지 않는다)
  });
  it("글린트 주기 — 별 25~60s · 별자리 별 10~20s · 지속 420ms", () => {
    expect([GLINT_MIN_MS, GLINT_MAX_MS, GLINT_CST_MIN_MS, GLINT_CST_MAX_MS, GLINT_MS]).toEqual([25000, 60000, 10000, 20000, 420]);
    for (const id of ids.slice(0, 50)) {
      const out = scintOf(id, false).glintMs, cst = scintOf(id, true).glintMs;
      expect(out).toBeGreaterThanOrEqual(GLINT_MIN_MS); expect(out).toBeLessThanOrEqual(GLINT_MAX_MS);
      expect(cst).toBeGreaterThanOrEqual(GLINT_CST_MIN_MS); expect(cst).toBeLessThanOrEqual(GLINT_CST_MAX_MS);
    }
  });
});

describe("글린트 20% — 결정론", () => {
  it("같은 id는 늘 같은 리듬·같은 판정", () => {
    for (const id of ids.slice(0, 30)) {
      expect(scintOf(id, false)).toEqual(scintOf(id, false));
      expect(glints(scintOf(id, false), false)).toBe(glints(scintOf(id, false), false));
    }
  });
  it("별의 약 20%만 글린트 · 별자리 별은 모두", () => {
    const share = ids.filter((id) => glints(scintOf(id, false), false)).length / ids.length;
    expect(LIGHT_GLINT_SHARE).toBe(0.2);
    expect(share).toBeGreaterThan(0.14);
    expect(share).toBeLessThan(0.26);
    for (const id of ids.slice(0, 50)) expect(glints(scintOf(id, true), true)).toBe(true);
  });
  it("글린트하지 않는 별은 어느 시각에도 ② 반지름이 그대로", () => {
    const quiet = ids.map((id) => scintOf(id, false)).filter((sc) => !glints(sc, false)).slice(0, 20);
    for (const sc of quiet) {
      // 글린트 창 한가운데(지속의 절반)를 정확히 짚는 시각
      const t = sc.glintMs - sc.glintOffMs + GLINT_MS / 2;
      expect(scintAt(sc, t).g).toBeGreaterThan(0.9); // 리듬상으로는 글린트 시각이지만
      expect(twinkleAt(sc, t, false, false).midRMul).toBe(1); // 몫 밖이라 반짝이지 않는다
    }
  });
});

describe("움직임 줄이기 → 상수", () => {
  it("twinkleAt(reduced)는 시각·별과 무관하게 STILL(코어 1 · 배율 1)", () => {
    expect(STILL).toEqual({ coreA: 1, midMul: 1, midCap: 1, midRMul: 1 });
    for (const id of ids.slice(0, 20)) {
      for (const inside of [false, true]) {
        const sc = scintOf(id, inside);
        for (const t of times.slice(0, 10)) expect(twinkleAt(sc, t, inside, true)).toBe(STILL);
      }
    }
  });
});
