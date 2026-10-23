/**
 * 색 변주 정본(src/graph/light-color.ts — 별 빛 정식): 전부 같은 hue의 hsl 변주이거나 두 기존 색의 섞음이다(새 색 아님).
 *   towardWhite(별 코어) · mixHex(위성 글리프·하늘) · nebulaTint(성운·별 ② 채도) 값 핀 · hex ↔ hsl 왕복 · coldestHue · 형식 밖은 지어내지 않는다.
 */
import { describe, it, expect } from "vitest";
import { parseHex, hexToHsl, hslToHex, nebulaTint, towardWhite, mixHex, coldestHue } from "@/graph/light-color";
import { ANCHOR_HUES, RESIDUAL_HUE } from "@/anchors/palette";

const ALL = [...ANCHOR_HUES, RESIDUAL_HUE].map((h) => h.toLowerCase());

describe("hex ↔ hsl 왕복", () => {
  it("앵커 팔레트 6색 + 잔여 회색이 그대로 돌아온다", () => {
    for (const hue of ALL) {
      const hsl = hexToHsl(hue)!;
      expect(hslToHex(...hsl), hue).toBe(hue);
    }
  });
  it("기본 색·형식 밖", () => {
    expect(parseHex("#ff8000")).toEqual([255, 128, 0]);
    expect(parseHex(" #FF8000 ")).toEqual([255, 128, 0]);
    expect(parseHex("rgba(1,2,3,1)")).toBeNull();
    expect(parseHex("#fff")).toBeNull();
    expect(hexToHsl("#ff0000")).toEqual([0, 1, 0.5]);
    expect(hexToHsl("#808080")![1]).toBe(0);
    expect(hslToHex(240, 1, 0.5)).toBe("#0000ff");
  });
});

describe("towardWhite — 별 코어(hue를 흰색 쪽으로)", () => {
  it("t = 0이면 그대로 · t = 1이면 흰색 · 범위 밖 t는 자른다", () => {
    for (const hue of ALL) {
      expect(towardWhite(hue, 0)).toBe(hue);
      expect(towardWhite(hue, 1)).toBe("#ffffff");
      expect(towardWhite(hue, 2)).toBe("#ffffff");
      expect(towardWhite(hue, -1)).toBe(hue);
    }
  });
  it("값 핀 — 명도 l + t(1 − l) · 채도 s(1 − t) · hue 그대로", () => {
    expect(towardWhite("#808080", 0.5)).toBe("#c0c0c0");
    expect(towardWhite("#ff0000", 0.45)).toBe(hslToHex(0, 0.55, 0.5 + 0.45 * 0.5));
    for (const hue of ANCHOR_HUES) {
      const [h0] = hexToHsl(hue)!;
      const [h1, s1, l1] = hexToHsl(towardWhite(hue, 0.45))!;
      const [, s0, l0] = hexToHsl(hue)!;
      expect(Math.min(Math.abs(h1 - h0), 360 - Math.abs(h1 - h0)), hue).toBeLessThan(2);
      expect(s1, hue).toBeCloseTo(s0 * 0.55, 1);
      expect(l1, hue).toBeCloseTo(l0 + 0.45 * (1 - l0), 1);
    }
  });
  it("형식 밖이면 입력 그대로", () => {
    expect(towardWhite("rgba(1,2,3,1)", 0.5)).toBe("rgba(1,2,3,1)");
  });
});

describe("mixHex — 두 기존 색의 RGB 선형 섞음", () => {
  it("값 핀 · 양 끝 · t는 0..1로 자른다", () => {
    expect(mixHex("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(mixHex("#0b0e1a", "#6f9dff", 0)).toBe("#0b0e1a");
    expect(mixHex("#0b0e1a", "#6f9dff", 1)).toBe("#6f9dff");
    // 하늘(C.bg × 가장 차가운 앵커 hue × LIGHT_SKY_TINT 0.04): 11+100·0.04=15 · 14+143·0.04≈20 · 26+229·0.04≈35
    expect(mixHex("#0b0e1a", "#6f9dff", 0.04)).toBe("#0f1423");
    expect(mixHex("#000000", "#ffffff", 3)).toBe("#ffffff");
  });
  it("하나라도 형식 밖이면 첫 색 그대로(--muted를 읽기 전 폴백 rgba면 위성 글리프는 SAT_COLOR)", () => {
    expect(mixHex("#e8edff", "rgba(140,152,190,1)", 0.3)).toBe("#e8edff");
    expect(mixHex("bad", "#ffffff", 0.3)).toBe("bad");
  });
});

describe("nebulaTint — 같은 hue의 채도·명도 변주", () => {
  it("값 핀 — 회색은 회색으로 밝아지고, 명도 1에서 자르고, 형식 밖은 그대로", () => {
    expect(nebulaTint("#808080", 0.6, 0.1)).toBe("#9a9a9a");
    expect(nebulaTint("#ffffff", 0.6, 0.1)).toBe("#ffffff");
    expect(nebulaTint("#ff0000", 1, 0)).toBe("#ff0000");
    expect(nebulaTint("#ff0000", 0, 0)).toBe("#808080");
    expect(nebulaTint("rgba(1,2,3,1)", 0.6, 0.1)).toBe("rgba(1,2,3,1)");
  });
});

describe("coldestHue — 하늘 남색의 재료", () => {
  it("청(240°)에 가장 가까운 유채색 · 회색은 제외 · 없으면 null", () => {
    expect(coldestHue(["#ff0000", "#0000ff", "#808080"])).toBe("#0000ff");
    expect(coldestHue(["#808080", "#ffffff"])).toBeNull();
    expect(coldestHue([])).toBeNull();
    expect(coldestHue(ANCHOR_HUES)).toBe("#6f9dff");
  });
});
