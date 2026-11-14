/**
 * 색 변주 정본(src/graph/light-color.ts — 별 빛 정식): 전부 같은 hue의 hsl 변주이거나 두 기존 색의 섞음이다(새 색 아님).
 *   towardWhite(별 코어) · mixHex(위성 글리프·하늘) · nebulaTint(성운·별 ② 채도) 값 핀 · hex ↔ hsl 왕복 · coldestHue · 형식 밖은 지어내지 않는다.
 */
import { describe, it, expect } from "vitest";
import { parseHex, hexToHsl, hslToHex, nebulaTint, towardWhite, mixHex, coldestHue, anchorInks } from "@/graph/light-color";
import { ANCHOR_HUES, RESIDUAL_HUE } from "@/anchors/palette";
import {
  LIGHT_CORE_WHITE, LIGHT_MID_SAT, LIGHT_RESIDUAL_CORE_WHITE, LIGHT_RESIDUAL_MID_SAT, ANCHOR_STAR_GLOW_MUL, ANCHOR_STAR_CORE_FRAC, ANCHOR_STAR_MID_FRAC,
} from "@/graph/fx-scale";
import * as fx from "@/graph/fx-scale";
import * as star from "@/app/anchor-star";
import { anchorStarStyle, anchorBarStyle, anchorEdgeStyle, anchorGlowLayer, anchorGlowInk } from "@/app/anchor-star";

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

describe("anchorInks — 앵커 색 정본(지도 별 세 겹과 같은 값, 11-14 화면 전부가 이것만 읽는다)", () => {
  it("코어·중간은 지도 별 아틀라스와 같은 변주, 바깥 번짐은 hue 그대로", () => {
    for (const h of ANCHOR_HUES) {
      expect(anchorInks(h)).toEqual({ core: towardWhite(h, LIGHT_CORE_WHITE), mid: nebulaTint(h, LIGHT_MID_SAT, 0), glow: h });
    }
  });
  it("잔여 회색은 지도처럼 코어를 더 희게·중간 채도를 덜", () => {
    expect(anchorInks(RESIDUAL_HUE)).toEqual({
      core: towardWhite(RESIDUAL_HUE, LIGHT_RESIDUAL_CORE_WHITE), mid: nebulaTint(RESIDUAL_HUE, LIGHT_RESIDUAL_MID_SAT, 0), glow: RESIDUAL_HUE,
    });
  });
  it("값 핀 — 파랑 #6f9dff: 코어 #c2d0ed · 중간 #7aa1f4", () => {
    expect(anchorInks("#6f9dff")).toMatchObject({ core: "#c2d0ed", mid: "#7aa1f4" });
  });
  it("앵커 별 점 스타일 — 옅은 코어는 반지름 29%까지, 50%부터 중간 색 + hue 번짐(지름 × GLOW_MUL)", () => {
    expect([Math.round(ANCHOR_STAR_CORE_FRAC * 100), ANCHOR_STAR_MID_FRAC]).toEqual([29, 0.5]); // 11-14 "가운데 옅은 것이 더 작아야"
    const s = anchorStarStyle("#6f9dff", 10);
    expect([s.width, s.height]).toEqual([10, 10]);
    expect(s.background).toBe("radial-gradient(circle, #c2d0ed 0 29%, #7aa1f4 50% 100%)");
    expect(s.boxShadow).toBe(`0 0 ${(10 * ANCHOR_STAR_GLOW_MUL).toFixed(1)}px #6f9dff`);
  });
  it("앵커 막대 = 또렷한 중간 색 + 둘레만 앵커 색으로 옅게 번짐(11-14 빛줄기는 \"별로\" → 번짐)", () => {
    expect(anchorBarStyle("#6f9dff")).toEqual({ background: "#7aa1f4", boxShadow: "0 0 4px rgba(111,157,255,0.75)" });
    // 왼쪽 강조선: 선은 중간 색, 왼쪽 바깥으로만 번진다(음수 퍼짐) · 바탕색은 그대로
    expect(anchorEdgeStyle("#6f9dff", 3, "var(--surface)")).toEqual({
      borderLeft: "3px solid #7aa1f4",
      boxShadow: "-2px 0 6px -2px rgba(111,157,255,0.75)",
      background: "var(--surface)",
    });
    expect(anchorEdgeStyle("#6f9dff", 2)).not.toHaveProperty("background");
  });
  it("이어 붙은 막대의 번짐 층 — 몸 아래 같은 조각을 흐리게(blur = 그림자 blur의 절반 · 같은 알파)", () => {
    expect(anchorGlowLayer(3)).toMatchObject({ position: "absolute", inset: 0, borderRadius: 3, filter: "blur(2px)", opacity: 0.75 });
  });
  it("잔여 = 빈 고리 · 빛이 없다(11-14 — 6번째 앵커 회청색과 색으로 갈리지 않아 모양으로)", () => {
    const mid = anchorInks(RESIDUAL_HUE).mid;
    expect(anchorStarStyle(RESIDUAL_HUE, 9)).toMatchObject({ background: "transparent", border: `1.5px solid ${mid}` });
    expect(anchorStarStyle(RESIDUAL_HUE, 9)).not.toHaveProperty("boxShadow");
    expect(anchorBarStyle(RESIDUAL_HUE)).toEqual({ background: mid });
    expect(anchorEdgeStyle(RESIDUAL_HUE, 3)).toEqual({ borderLeft: `3px solid ${mid}` });
    expect([anchorGlowInk(RESIDUAL_HUE), anchorGlowInk(ANCHOR_HUES[5])]).toEqual(["transparent", ANCHOR_HUES[5]]);
    // 6번째 앵커는 그대로 작은 별(번짐 있음)
    expect(anchorStarStyle(ANCHOR_HUES[5], 9)).toHaveProperty("boxShadow");
  });
  it("은퇴 — 빛줄기 막대(anchorTube · ANCHOR_BAR_EDGE_FRAC, 11-14 하루 쓰고 뺐다)", () => {
    expect((star as Record<string, unknown>).anchorTube).toBeUndefined();
    expect((fx as Record<string, unknown>).ANCHOR_BAR_EDGE_FRAC).toBeUndefined();
  });
});
