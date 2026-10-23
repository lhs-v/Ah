import { describe, it, expect } from "vitest";
import { bakeNebula } from "@/graph/nebula";
import { nebulaTint, parseHex } from "@/graph/light-color";
import { NEBULA_SAT_MUL, NEBULA_LIGHT_ADD, NEBULA_ALPHA_MAX, NEBULA_SIGMA_FRAC, NEBULA_STAGE_ALPHA } from "@/graph/fx-scale";
import { ANCHOR_HUES } from "@/anchors/palette";

/** 테스트 쪽 독립 rgb → hsl(0..360, 0..1, 0..1). */
function hsl(hex: string): [number, number, number] {
  const [r, g, b] = parseHex(hex)!.map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  return [h, s, l];
}

// 혜성 2묶음 E(사용자 "성운은 시각적으로 잘 안 보인다"): 값 둘을 키우고, 색은 같은 hue의 채도 ↓·명도 ↑ 변주(별과 구분 — 새 색 아님).
// 별 빛 정식(별 = 점광원 — 빛 효과에 묻히지 않게): 알파 상한 0.25 → 0.40 · σ 0.06 → 0.08 · Z1 단계 0.4 → 0.5.
describe("성운 가시성 — nebulaTint·수치", () => {
  it("수치(사용자 결정): 알파 상한 0.40 · σ 0.08 · 단계 [1, 0.5, 0] · 채도 ×0.6 · 명도 +0.1", () => {
    expect([NEBULA_ALPHA_MAX, NEBULA_SIGMA_FRAC, NEBULA_SAT_MUL, NEBULA_LIGHT_ADD]).toEqual([0.4, 0.08, 0.6, 0.1]);
    expect([...NEBULA_STAGE_ALPHA]).toEqual([1, 0.5, 0]);
  });

  it("앵커 팔레트 6색 — hue는 그대로(±2°, 8비트 반올림), 채도 ×0.6, 명도 +0.1", () => {
    for (const hue of ANCHOR_HUES) {
      const [h0, s0, l0] = hsl(hue);
      const [h1, s1, l1] = hsl(nebulaTint(hue, NEBULA_SAT_MUL, NEBULA_LIGHT_ADD));
      const dh = Math.abs(h1 - h0);
      expect(Math.min(dh, 360 - dh), hue).toBeLessThan(2);
      expect(s1, hue).toBeCloseTo(s0 * NEBULA_SAT_MUL, 1);
      expect(l1, hue).toBeCloseTo(Math.min(1, l0 + NEBULA_LIGHT_ADD), 1);
      expect(nebulaTint(hue, NEBULA_SAT_MUL, NEBULA_LIGHT_ADD)).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("무채색·형식 밖 — 회색은 회색으로 밝아지고, 형식 밖은 그대로(지어내지 않는다)", () => {
    expect(nebulaTint("#808080", 0.6, 0.1)).toBe("#9a9a9a");
    expect(nebulaTint("rgba(1,2,3,1)", 0.6, 0.1)).toBe("rgba(1,2,3,1)");
    expect(nebulaTint("#ffffff", 0.6, 0.1)).toBe("#ffffff"); // 명도 1에서 자름
  });

  it("바뀐 값으로 굽은 성운도 합성 알파 ≤ 상한", () => {
    const stars = ANCHOR_HUES.flatMap((hue, i) => Array.from({ length: 5 }, (_, k) => ({ x: i * 10 + k, y: k * 3, hue: nebulaTint(hue, NEBULA_SAT_MUL, NEBULA_LIGHT_ADD) })));
    const bake = bakeNebula(stars, { size: 32, sigmaFrac: NEBULA_SIGMA_FRAC, alphaMax: NEBULA_ALPHA_MAX })!;
    let maxA = 0;
    for (let i = 3; i < bake.data.length; i += 4) maxA = Math.max(maxA, bake.data[i]);
    expect(maxA).toBeGreaterThan(0);
    expect(maxA).toBeLessThanOrEqual(Math.ceil(NEBULA_ALPHA_MAX * 255));
  });
});
