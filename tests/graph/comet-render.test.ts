/**
 * 혜성 꼬리 순수 기하(src/graph/comet-geom.ts — comet-render drawCometTail이 부른다, 혜성 v3 정식). 캔버스 없이:
 *   스쳐 가는 먼지의 시작점은 머리 앞 보이지 않는 반원(③ × 1.2) 위, 각은 앞 방향 기준 ±60° 안 · 끝은 꼬리 쪽 ③ × 6 ·
 *   혜성당 먼지 1~2알(움직임 줄이기면 0) · 매듭 2개의 t는 0..1을 흐름 위상만큼 밀려 돈다.
 */
import { describe, it, expect } from "vitest";
import { cometFlow, cometKnots, cometDustCount, cometDust } from "@/graph/comet-geom";
import { COMET_DUST_FROM, COMET_DUST_TO, COMET_DUST_ARC_DEG, COMET_KNOT_N, COMET_KNOT_ALPHA } from "@/graph/fx-scale";
import { COMET_FLOW_MS, COMET_DUST_PASS_MS } from "@/graph/motion";

const ARC = (COMET_DUST_ARC_DEG * Math.PI) / 180;

describe("스쳐 가는 먼지 — 시작 반원·각·지나가는 길", () => {
  const r3 = 10;
  const drifts = [{ dx: 0, dy: 0 }, { dx: -3, dy: 2.5 }, { dx: 1.7, dy: -1.1 }];
  it("시작점은 머리 앞 반원(중심에서 ③ × FROM) 위, 각은 ±ARC_DEG 안, 머리 앞(−x) 쪽", () => {
    for (const drift of drifts) {
      for (let k = 0; k < 40; k++) {
        const now = k * 137.3; // 여러 회차를 지난다
        for (let q = 0; q < 2; q++) {
          const d = cometDust(q, 2, now, drift, r3);
          expect(Math.hypot(d.x0, d.y0)).toBeCloseTo(COMET_DUST_FROM * r3, 9);
          expect(Math.abs(d.th)).toBeLessThanOrEqual(ARC + 1e-12);
          expect(d.x0).toBeLessThan(0); // cos(±60°) ≥ 0.5 > 0 → 앞쪽
          expect(d.a).toBeGreaterThanOrEqual(0);
          expect(d.a).toBeLessThan(1);
        }
      }
    }
  });
  it("꼬리 축과 나란히 지나간다 — y는 시작 그대로, a = 0에서 시작점 · a → 1에서 x → ③ × TO", () => {
    const drift = { dx: 0, dy: 0 };
    const d0 = cometDust(0, 1, 0, drift, r3); // u = 0.5 + 0 → a = 0.5
    expect(d0.y).toBe(d0.y0);
    // 같은 회차 안에서 시간을 돌려 a = 0 근처·1 근처를 본다(회차가 같으면 th·시작점이 같다).
    const start = 0.5 * COMET_DUST_PASS_MS; // u = 0.5 + 0.5 = 1 → a = 0, cyc = 1
    const a0 = cometDust(0, 1, start, drift, r3);
    expect(a0.a).toBeCloseTo(0, 9);
    expect(a0.x).toBeCloseTo(a0.x0, 9);
    const late = cometDust(0, 1, start + COMET_DUST_PASS_MS * 0.999999, drift, r3);
    expect(late.cyc).toBe(a0.cyc);
    expect(late.x).toBeCloseTo(COMET_DUST_TO * r3, 3);
  });
  it("회차가 바뀌면 시작 자리가 바뀐다(결정적 해시 — 같은 입력은 같은 자리)", () => {
    const drift = { dx: 0.4, dy: 0.9 };
    const a = cometDust(0, 1, 100, drift, r3), b = cometDust(0, 1, 100, drift, r3);
    expect(a).toEqual(b);
    const next = cometDust(0, 1, 100 + COMET_DUST_PASS_MS, drift, r3);
    expect(next.cyc).toBe(a.cyc + 1);
    expect(next.th).not.toBeCloseTo(a.th, 6);
  });
});

describe("먼지 알 수 — 혜성당 1~2", () => {
  it("정규화 속도 0 → 1알 · 1 → 2알 · 범위 밖도 1~2 · 움직임 줄이기면 0", () => {
    expect(cometDustCount(0, false)).toBe(1);
    expect(cometDustCount(0.4, false)).toBe(1);
    expect(cometDustCount(0.5, false)).toBe(2);
    expect(cometDustCount(1, false)).toBe(2);
    expect(cometDustCount(5, false)).toBe(2);
    expect(cometDustCount(-3, false)).toBeGreaterThanOrEqual(0);
    expect(cometDustCount(-3, false)).toBeLessThanOrEqual(2);
    expect(cometDustCount(1, true)).toBe(0);
  });
});

describe("매듭 — 흐름 위상", () => {
  it("매듭 2개 · t는 [0, 1) · 등간격(1/N) · 알파는 0..KNOT_ALPHA, 끝(t → 1)에서 0", () => {
    for (let s = 0; s <= 20; s++) {
      const knots = cometKnots(s / 20);
      expect(knots).toHaveLength(COMET_KNOT_N);
      for (const k of knots) {
        expect(k.t).toBeGreaterThanOrEqual(0);
        expect(k.t).toBeLessThan(1);
        expect(k.a).toBeGreaterThanOrEqual(0);
        expect(k.a).toBeLessThanOrEqual(COMET_KNOT_ALPHA);
      }
      const gap = (((knots[1].t - knots[0].t) % 1) + 1) % 1;
      expect(gap).toBeCloseTo(1 / COMET_KNOT_N, 9);
    }
    expect(cometKnots(0)[0]).toEqual({ t: 0, a: 0 }); // 머리에서 새로 난다(페이드인 시작)
  });
  it("흐름 위상: 움직임 줄이기면 0 · 아니면 COMET_FLOW_MS에 한 바퀴", () => {
    expect(cometFlow(1234, 0.5, true)).toBe(0);
    expect(cometFlow(0, 0, false)).toBe(0);
    expect(cometFlow(COMET_FLOW_MS / 4, 0, false)).toBeCloseTo(0.25, 9);
    expect(cometFlow(COMET_FLOW_MS * 3 + COMET_FLOW_MS / 2, 0, false)).toBeCloseTo(0.5, 9);
  });
});
