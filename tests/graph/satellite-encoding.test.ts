import { describe, it, expect } from "vitest";
import { SAT_COLOR, SAT_SHAPE } from "@/app/graph/satellite-encoding";
import { COMET_RGB } from "@/app/graph/comet-color";
import { MY_AREA_SEED } from "@/classify/my-areas";
import { AREA_PALETTE } from "@/classify/evolution";

// 지도의 비-Area 채널(위성·혜성)이 Area 색 예산을 먹지 않는다는 계약(G-1). 실사고 3건:
//   · satModel=#f2994a = HUE.generative 완전 동일, satDataset=#5ecb8a = HUE.vision 동일
//     → 궤도 점이 "생성모델 논문"인지 "HF 모델 아티팩트"인지 지도에서 구분 불가.
//   · 계보 카드 🔥 트렌딩도 #f2994a(=HUE.generative) — 카드는 지도 점의 범례를 겸하는 자리다.
// 위성은 모양으로, 혜성은 자기 머리색으로 구분한다 — 둘 다 Area hue를 침범하지 않는다.

/** 명도 차 임계 — 위성(무채 고명도)이 어느 Area hue와도 이만큼은 벌어져야 한다.
 *  회청 근접 재발 방지: satRepo=#cbd2ea가 HUE.foundations=#8a9bb5와 같은 회청 대역이었다. */
const MIN_LUMINANCE_GAP = 0.18;

/** Area hue의 두 원천을 모두 덮는다(중복 제거·출처 표기):
 *   · MY_AREA_SEED — 시드 8종의 hue.
 *   · AREA_PALETTE — 분화로 태어난 Area가 받는 슬롯(evolution.ts의 독립 선언).
 *  현재 두 배열의 값은 겹치지만 선언이 독립이라, 한쪽만 순회하면 다른 쪽이 고명도 슬롯을 얻을 때
 *  테스트는 통과한 채 지도에서 충돌한다. */
const AREA_HUES: { hue: string; src: string }[] = (() => {
  const seen = new Map<string, string>();
  for (const a of MY_AREA_SEED) seen.set(a.hue.toLowerCase(), `MY_AREA_SEED:${a.slug}`);
  for (const h of AREA_PALETTE) if (!seen.has(h.toLowerCase())) seen.set(h.toLowerCase(), "AREA_PALETTE");
  return [...seen].map(([hue, src]) => ({ hue, src }));
})();

/** hex(#rrggbb) → WCAG 상대휘도(0~1). 표준식을 테스트 내부에 순수 구현(구현 코드와 독립적으로 검증).
 *  L = 0.2126R + 0.7152G + 0.0722B, 각 채널은 sRGB 역감마 적용. */
function relativeLuminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`relativeLuminance: 잘못된 hex — ${hex}`);
  const n = parseInt(m[1], 16);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const r = lin(((n >> 16) & 255) / 255);
  const g = lin(((n >> 8) & 255) / 255);
  const b = lin((n & 255) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 두 색의 상대휘도 차(절댓값). */
const luminanceGap = (a: string, b: string) => Math.abs(relativeLuminance(a) - relativeLuminance(b));

/** hex → "r,g,b"(COMET_RGB와 같은 표기)로. 표기가 달라 충돌을 못 보는 일이 없게 한쪽으로 모은다. */
const rgbTriple = (hex: string): string => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`rgbTriple: 잘못된 hex — ${hex}`);
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
};

/** "r,g,b" → hex(휘도 헬퍼 재사용용 — 임계·계산식을 혜성용으로 복제하지 않는다). */
const hexOfTriple = (t: string): string =>
  "#" + t.split(",").map((c) => Number(c).toString(16).padStart(2, "0")).join("");

describe("graph/satellite-encoding — 위성을 색 채널에서 퇴출(G-1)", () => {
  it("두 hue 원천(시드·분화 팔레트)을 모두 순회한다", () => {
    // 계약의 커버리지 자체를 못박는다 — 원천이 늘거나 순회가 빠지면 여기서 먼저 깨진다.
    expect(AREA_HUES.length).toBeGreaterThanOrEqual(new Set(MY_AREA_SEED.map((a) => a.hue.toLowerCase())).size);
    for (const h of AREA_PALETTE) expect(AREA_HUES.map((a) => a.hue)).toContain(h.toLowerCase());
  });

  it("위성 색은 어떤 Area hue와도 동일하지 않다(색 예산 반납)", () => {
    expect(AREA_HUES.map((a) => a.hue)).not.toContain(SAT_COLOR.toLowerCase());
  });

  it("위성 색은 모든 Area hue와 충분히 밝기 차이가 난다(회청 근접 재발 방지)", () => {
    // 위성은 무채 고명도이므로 hue 간격은 무의미 → '명도 차 ≥ 임계'를 계약으로 못박는다.
    for (const a of AREA_HUES) {
      expect(luminanceGap(SAT_COLOR, a.hue), `${a.src}(${a.hue}) 명도 차`).toBeGreaterThanOrEqual(MIN_LUMINANCE_GAP);
    }
  });

  it("위성 3종은 서로 다른 모양으로 구분된다(색 아님)", () => {
    const shapes = Object.values(SAT_SHAPE);
    expect(new Set(shapes).size).toBe(shapes.length);
  });
});

describe("graph/comet-color — 혜성(트렌딩)도 Area 색 예산을 먹지 않는다(G-1)", () => {
  it("혜성색은 어떤 Area hue와도 동일하지 않다", () => {
    // 카드 🔥가 #f2994a(=HUE.generative)였던 재발 방지. 표기(#hex vs r,g,b)가 달라도 잡히게 통일 비교.
    for (const a of AREA_HUES) expect(rgbTriple(a.hue), `${a.src}(${a.hue})`).not.toBe(COMET_RGB);
  });

  it("혜성색은 모든 Area hue와 충분히 밝기 차이가 난다(위성과 동일 임계)", () => {
    const cometHex = hexOfTriple(COMET_RGB);
    for (const a of AREA_HUES) {
      expect(luminanceGap(cometHex, a.hue), `${a.src}(${a.hue}) 명도 차`).toBeGreaterThanOrEqual(MIN_LUMINANCE_GAP);
    }
  });
});
