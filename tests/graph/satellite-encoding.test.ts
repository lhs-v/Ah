import { describe, it, expect } from "vitest";
import { SAT_COLOR, SAT_SHAPE } from "@/app/graph/satellite-encoding";
import { MY_AREA_SEED } from "@/classify/my-areas";

// 위성이 Area 색 예산을 먹지 않는다는 계약(G-1). 이전 실사고: satModel=#f2994a는 HUE.generative와
// 완전 동일 리터럴, satDataset=#5ecb8a는 HUE.vision과 동일 → 궤도 점이 "생성모델 논문"인지
// "HF 모델 아티팩트"인지 지도에서 구분 불가. 위성은 색 채널에서 영구 퇴출하고 모양으로만 구분한다.

/** 명도 차 임계 — 위성(무채 고명도)이 어느 Area hue와도 이만큼은 벌어져야 한다.
 *  회청 근접 재발 방지: satRepo=#cbd2ea가 HUE.foundations=#8a9bb5와 같은 회청 대역이었다. */
const MIN_LUMINANCE_GAP = 0.18;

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

describe("graph/satellite-encoding — 위성을 색 채널에서 퇴출(G-1)", () => {
  it("위성 색은 어떤 Area hue와도 동일하지 않다(색 예산 반납)", () => {
    const areaHues = new Set(MY_AREA_SEED.map((a) => a.hue.toLowerCase()));
    expect(areaHues.has(SAT_COLOR.toLowerCase())).toBe(false);
  });

  it("위성 색은 모든 Area hue와 충분히 밝기 차이가 난다(회청 근접 재발 방지)", () => {
    // 위성은 무채 고명도이므로 hue 간격은 무의미 → '명도 차 ≥ 임계'를 계약으로 못박는다.
    for (const a of MY_AREA_SEED) {
      expect(luminanceGap(SAT_COLOR, a.hue), `${a.slug}(${a.hue}) 명도 차`).toBeGreaterThanOrEqual(MIN_LUMINANCE_GAP);
    }
  });

  it("위성 3종은 서로 다른 모양으로 구분된다(색 아님)", () => {
    const shapes = Object.values(SAT_SHAPE);
    expect(new Set(shapes).size).toBe(shapes.length);
  });
});
