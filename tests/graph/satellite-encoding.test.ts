import { describe, it, expect } from "vitest";
import {
  SAT_COLOR,
  SAT_SHAPE,
  SAT_BASE_RAD,
  SAT_ZOOM_PIVOT,
  SAT_SQUARE_FACTOR,
  type SatShape,
  satRadius,
  satRingLineWidth,
  satRepoBaseRad,
  satLaneOrbits,
  SAT_LIGHT_GLYPH_MUL,
  SAT_LIGHT_LANE_GAP_PX,
  SAT_LIGHT_PERIOD_MS,
  SAT_LIGHT_DIR,
  SAT_KIND_OF,
  SAT_KIND_INDEX,
  satOrbitPhase,
  satOrbitPeriodMs,
  SAT_ORBIT_BASE_S,
  satTailGeom,
  satTailAngle,
  SAT_TAIL_LEN_BASE,
  SAT_TAIL_LEN_SPEED,
  SAT_TAIL_WAKE_LEN,
  SAT_TAIL_WAKE_W,
  SAT_TAIL_WAKE_ALPHA,
  SAT_TAIL_KNOT_R,
  SAT_TAIL_KNOT_ALPHA,
  SAT_TAIL_KNOT_STILL_T,
} from "@/app/graph/satellite-encoding";
import { COMET_RGB } from "@/app/graph/comet-color";
import { SAT_ORBIT_MODEL_MS, SAT_ORBIT_DATASET_MS } from "@/graph/motion";
import { ANCHOR_HUES, RESIDUAL_HUE } from "@/anchors/palette";

// 지도의 비-Area 채널(위성·혜성)이 Area 색 예산을 먹지 않는다는 계약(G-1). 실사고 3건:
//   · satModel=#f2994a = HUE.generative 완전 동일, satDataset=#5ecb8a = HUE.vision 동일
//     → 궤도 점이 "생성모델 논문"인지 "HF 모델 아티팩트"인지 지도에서 구분 불가.
//   · 계보 카드 🔥 트렌딩도 #f2994a(=HUE.generative) — 카드는 지도 점의 범례를 겸하는 자리다.
// 위성은 모양으로, 혜성은 자기 머리색으로 구분한다 — 둘 다 Area hue를 침범하지 않는다.

/** 명도 차 임계 — 위성(무채 고명도)이 어느 Area hue와도 이만큼은 벌어져야 한다.
 *  회청 근접 재발 방지: satRepo=#cbd2ea가 HUE.foundations=#8a9bb5와 같은 회청 대역이었다. */
const MIN_LUMINANCE_GAP = 0.18;

/** Area(앵커) hue 원천 = 앵커 팔레트 6색 + 잔여 회색 — src/anchors/palette.ts 한 벌(앵커 묶음이 구 MY_AREA_SEED·AREA_PALETTE
 *  두 선언을 흡수했다. view3 LANE_HUE는 이제 그 파생이라 따로 순회할 원천이 아니다). */
const AREA_HUES: { hue: string; src: string }[] = [
  ...ANCHOR_HUES.map((h, i) => ({ hue: h.toLowerCase(), src: `ANCHOR_HUES[${i}]` })),
  { hue: RESIDUAL_HUE.toLowerCase(), src: "RESIDUAL_HUE" },
];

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
  it("앵커 팔레트 6색 + 잔여 회색을 모두 순회한다", () => {
    // 계약의 커버리지 자체를 못박는다 — 팔레트가 늘거나 순회가 빠지면 여기서 먼저 깨진다.
    expect(AREA_HUES).toHaveLength(ANCHOR_HUES.length + 1);
    expect(new Set(AREA_HUES.map((a) => a.hue)).size).toBe(ANCHOR_HUES.length + 1);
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

// ── 크기·궤도 기하 계약 ────────────────────────────────────────────────────────
// 왜 이 블록이 존재하는가: 위 "모양이 서로 다르다" 테스트는 문자열 3개가 서로 다른지만 봤다.
// 그 계약을 통과한 채 `rad = sat.rad / globalScale`(=화면 반경 1.5px 상수)이 배포됐고, 실측 결과
//   · disc와 square가 4×4px bbox에서 peak alpha 0.85로 사실상 동일(차이는 모서리 4픽셀)
//   · ring은 선폭 0.6px < 1px라 완전히 칠해지는 픽셀이 하나도 없어 '어두운 점'으로 읽힘
//   · 노드 원은 /globalScale을 안 하므로, 확대할수록 위성만 상대적으로 작아짐(식별하려는 바로 그 순간)
// 즉 "모양으로 구분한다"는 주장은 픽셀이 그만큼 있어야 성립한다. 아래 테스트는 그 지각적 전제를
// 산술로 바꿔 못박는다 — 모양 문자열이 아니라 화면 px가 계약이다.
describe("graph/satellite-encoding — 모양이 판독될 만큼의 화면 픽셀이 있는가(G-1 회귀)", () => {
  /** 렌더 게이트(graph3-client 위성 블록: globalScale ≥ 0.5)와 실사용 확대 상한. */
  const MIN_GS = 0.5;
  const MAX_GS = 8;

  /** [from, to] 구간 표본(부동소수 누적 오차 없이). */
  const zooms = (from: number, to: number, step: number): number[] => {
    const out: number[] = [];
    for (let i = 0; from + i * step <= to + 1e-9; i++) out.push(from + i * step);
    return out;
  };

  /** 화면 반경(px). 캔버스 ctx가 globalScale로 스케일되므로 화면 px = 그래프 단위 × globalScale. */
  const screenRad = (baseRad: number, gs: number): number => satRadius(baseRad, gs) * gs;

  it("피벗 이하에서 화면 반경이 배율과 무관하게 상수다(원경 과밀 방지)", () => {
    const ref = screenRad(SAT_BASE_RAD, MIN_GS);
    for (const gs of zooms(MIN_GS, SAT_ZOOM_PIVOT, 0.05)) {
      expect(screenRad(SAT_BASE_RAD, gs), `gs=${gs}`).toBeCloseTo(ref, 10);
    }
    // 상수 구간의 값이 곧 base — "sat.rad = 피벗 이하에서의 화면 px 반경"이라는 단위 약속.
    expect(ref).toBeCloseTo(SAT_BASE_RAD, 10);
  });

  it("피벗 위에서 화면 반경이 단조 증가한다 — 구 rad/globalScale이 어긴 바로 그 성질", () => {
    // 구식은 전 구간에서 화면 반경 1.5px 상수였다: 0.5→4로 확대해도 위성이 1픽셀도 커지지 않았다.
    const above = zooms(SAT_ZOOM_PIVOT, MAX_GS, 0.25);
    for (let i = 1; i < above.length; i++) {
      expect(screenRad(SAT_BASE_RAD, above[i]), `gs=${above[i]}`).toBeGreaterThan(screenRad(SAT_BASE_RAD, above[i - 1]));
    }
    // 확대가 실제로 '보상'이 되는 정도인지: 4배율 위성은 1배율보다 2배 넘게 크다.
    expect(screenRad(SAT_BASE_RAD, 4)).toBeGreaterThan(screenRad(SAT_BASE_RAD, 1) * 2);
  });

  it("최저 렌더 배율(0.5)에서도 모델·데이터셋 화면 지름이 6px 이상이다", () => {
    // 임계 6px의 근거: 지름 6px이면 사각의 반변이 ~2.8px이고 모서리가 원보다 반변×(√2−1)≈1.2px
    //   더 뻗는다 — 안티에일리어싱 후에도 '각'이 면으로 남는다. 윤곽 원도 안에 구멍이 남는다(아래 테스트).
    //   구식 1.5px(지름 3px)에서는 모서리 차가 0.6px라 모서리 4픽셀의 미세한 명도차로만 남았다.
    expect(screenRad(SAT_BASE_RAD, MIN_GS) * 2).toBeGreaterThanOrEqual(6);
  });

  it("윤곽 원 화면 선폭이 [0.5, 8] 전 구간에서 1px 이상이다", () => {
    // 1px 미만이면 어떤 픽셀도 완전 피복되지 않아 최대 알파가 선폭에 비례해 떨어진다 —
    // 실측 peak alpha 0.40~0.54. 사용자에게는 '윤곽 원'이 아니라 '어두운 점'이었다.
    for (const gs of zooms(MIN_GS, MAX_GS, 0.05)) {
      const rad = satRadius(SAT_BASE_RAD, gs);
      expect(satRingLineWidth(rad, gs) * gs, `gs=${gs}`).toBeGreaterThanOrEqual(1);
    }
  });

  it("윤곽 원 안쪽 구멍이 모든 배율에서 남는다 — 채운 원과 구분되는 유일한 근거", () => {
    // 선폭 하한만 두면 고배율에서 선이 반경을 다 먹어 '채운 원'이 될 수 있다(=disc와 충돌).
    // 선폭이 반경에 비례하는 항을 함께 두는 이유가 이것이다.
    for (const gs of zooms(MIN_GS, MAX_GS, 0.25)) {
      const rad = satRadius(SAT_BASE_RAD, gs);
      const holeDiameterPx = (rad - satRingLineWidth(rad, gs) / 2) * gs * 2;
      expect(holeDiameterPx, `gs=${gs}`).toBeGreaterThanOrEqual(4);
    }
  });

  it("레포 stars 로그 인코딩이 보존된다 — 별이 많으면 반드시 크다(여러 배율에서)", () => {
    const starSteps = [0, 9, 99, 999, 9_999, 99_999];
    for (const gs of [MIN_GS, 1, SAT_ZOOM_PIVOT, 4, MAX_GS]) {
      for (let i = 1; i < starSteps.length; i++) {
        expect(
          screenRad(satRepoBaseRad(starSteps[i]), gs),
          `stars ${starSteps[i - 1]}→${starSteps[i]} @gs=${gs}`,
        ).toBeGreaterThan(screenRad(satRepoBaseRad(starSteps[i - 1]), gs));
      }
    }
    // 로그다(선형이 아니다): 10배마다 같은 증가폭. 계수 1/2 유지 → 10배당 반경 +0.5px.
    expect(satRepoBaseRad(999) - satRepoBaseRad(99)).toBeCloseTo(satRepoBaseRad(99) - satRepoBaseRad(9), 10);
    expect(satRepoBaseRad(99) - satRepoBaseRad(9)).toBeCloseTo(0.5, 10);
    // 별 0개 레포는 모델·데이터셋과 같은 기준 반경에서 출발한다(크기 입구가 하나라는 뜻).
    expect(satRepoBaseRad(0)).toBe(SAT_BASE_RAD);
  });

  /** 모양별 실제 발자국(그래프 단위) — graph3-client가 그리는 도형에서 직접 유도한다.
   *  이 표를 satOuterExtent에서 가져오지 않는 것이 요점이다: 예전 이 테스트는 모든 모양에
   *  윤곽 원 공식을 적용해 `4.5 > 3.4`라는 항등식으로 축약됐고, 그래서 어떤 기하를 넣어도
   *  통과했다(사각 모서리가 궤도 여유를 뚫고 나간 것을 놓친 이유).
   *    · disc   — ctx.arc(rad) + fill()            → rad
   *    · square — fillRect(반변 = rad×계수)         → 모서리 대각선 rad×계수×√2
   *    · ring   — ctx.arc(rad) + stroke(lineWidth) → rad + 선폭/2 */
  const footprint = (shape: SatShape, base: number, gs: number): number => {
    const rad = satRadius(base, gs);
    switch (shape) {
      case "disc": return rad;
      case "square": return rad * SAT_SQUARE_FACTOR * Math.SQRT2;
      case "ring": return rad + satRingLineWidth(rad, gs) / 2;
    }
  };

  it("궤도 띠가 가장자리 기준이다 — 피벗 이상에서 어떤 모양도 노드·traceOn 링을 덮지 않고, 띠끼리 겹치지 않는다", () => {
    // 궤도가 중심 기준(node r + 4/globalScale)이면 커진 위성이 노드를 덮는다. 또 traceOn 진행 호가
    // r + 2.4/globalScale에 선폭 2/globalScale로 그려져 바깥 끝이 노드 edge + 3.4 화면 px —
    // 가장 안쪽(레포) 띠의 노드 쪽 끝은 그보다 밖이어야 한다(가장 먼 점은 사각의 모서리다). 피벗 이하는 원경 축소(별과 같은 배율)라 화면 간격도 준다.
    const TRACE_RING_OUTER_PX = 3.4;
    const nodeRads = [7, 12, 30]; // nodeRadiusByCitations 치역(그래프 단위)
    const k = SAT_LIGHT_GLYPH_MUL;
    for (const gs of zooms(SAT_ZOOM_PIVOT, MAX_GS, 0.25)) {
      for (const r of nodeRads) {
        for (const stars of [null, 5, 99_999]) {
          const repoBase = stars == null ? SAT_BASE_RAD : satRepoBaseRad(stars);
          const lanes = satLaneOrbits(r, stars == null ? null : repoBase, gs, k);
          const eRepo = footprint(SAT_SHAPE.repo, repoBase * k, gs);
          const eModel = footprint(SAT_SHAPE.model, SAT_BASE_RAD * k, gs);
          const eData = footprint(SAT_SHAPE.dataset, SAT_BASE_RAD * k, gs);
          const at = `gs=${gs} r=${r} stars=${stars}`;
          expect((lanes.repo - eRepo - r) * gs, at).toBeGreaterThan(TRACE_RING_OUTER_PX);
          // 띠 사이 = SAT_LIGHT_LANE_GAP_PX 화면 px(피벗 이상 화면 고정) — 안쪽 띠의 바깥 끝과 바깥 띠의 안쪽 끝.
          expect(((lanes.model - eModel) - (lanes.repo + eRepo)) * gs, at).toBeCloseTo(SAT_LIGHT_LANE_GAP_PX, 6);
          expect(((lanes.dataset - eData) - (lanes.model + eModel)) * gs, at).toBeCloseTo(SAT_LIGHT_LANE_GAP_PX, 6);
        }
      }
    }
  });

  it("사각은 모서리가 원보다 멀리 뻗는다 — 궤도 여유가 그 대각선을 반영해야 한다", () => {
    // 결함의 형태를 직접 못박는다: 사각의 최대 반경은 반변이 아니라 대각선이다.
    // (윤곽 원 공식 rad+선폭/2 = 최대 1.15×rad로는 1.315×rad인 이 모서리를 절대 덮지 못한다.)
    for (const gs of [MIN_GS, 1.5, 4, MAX_GS]) {
      const rad = satRadius(SAT_BASE_RAD, gs);
      expect(footprint(SAT_SHAPE.model, SAT_BASE_RAD, gs), `gs=${gs}`)
        .toBeGreaterThan(footprint(SAT_SHAPE.dataset, SAT_BASE_RAD, gs));
      expect(footprint(SAT_SHAPE.model, SAT_BASE_RAD, gs)).toBeCloseTo(rad * 1.3152, 3);
    }
  });

  it("궤도 자리 = 종류 — 레포 안쪽 · 모델 중간 · 데이터셋 바깥, 없는 종류도 자리를 비워 둔다", () => {
    for (const gs of [MIN_GS, 1, 2, 4, MAX_GS]) {
      const withRepo = satLaneOrbits(12, satRepoBaseRad(1_000), gs);
      expect(withRepo.repo).toBeLessThan(withRepo.model);
      expect(withRepo.model).toBeLessThan(withRepo.dataset);
      // 레포가 없어도 모델·데이터셋은 같은 기준 반경 띠 뒤에 선다(레포 자리 = SAT_BASE_RAD 폭).
      const noRepo = satLaneOrbits(12, null, gs);
      expect(noRepo.model).toBeCloseTo(satLaneOrbits(12, SAT_BASE_RAD, gs).model, 10);
    }
  });
});

// 혜성 2묶음 D — 위성 꼬리(레포 스타 속도 상위): 지름 × (3 + 3 × 정규화 속도) · 궤도 접선(공전 진행 반대쪽).
// 혜성 v3 정식 — 꼬리는 별 혜성과 같은 문법의 축소판: 자취(반경 × 6 · 폭 × 0.9 · 알파 0.5) + 매듭 1개(반경 × 1 · 알파 0.3 · 정지 자리 0.4).
describe("위성 꼬리 기하 — satTailGeom·satTailAngle", () => {
  it("길이는 위성 지름 기준 · 정규화 속도는 0..1로 자른다", () => {
    const rad = 2;
    expect(satTailGeom(rad, 0)).toEqual({ len: 4 * SAT_TAIL_LEN_BASE });
    expect(satTailGeom(rad, 1).len).toBeCloseTo(4 * (SAT_TAIL_LEN_BASE + SAT_TAIL_LEN_SPEED), 10);
    expect(satTailGeom(rad, 0.5).len).toBeCloseTo(4 * (3 + 1.5), 10);
    expect(satTailGeom(rad, 7)).toEqual(satTailGeom(rad, 1));
    expect(satTailGeom(rad, -1)).toEqual(satTailGeom(rad, 0));
    expect([SAT_TAIL_LEN_BASE, SAT_TAIL_LEN_SPEED]).toEqual([3, 3]);
    expect([SAT_TAIL_WAKE_LEN, SAT_TAIL_WAKE_W, SAT_TAIL_WAKE_ALPHA]).toEqual([6, 0.9, 0.5]);
    expect([SAT_TAIL_KNOT_R, SAT_TAIL_KNOT_ALPHA, SAT_TAIL_KNOT_STILL_T]).toEqual([1, 0.3, 0.4]);
  });

  it("꼬리는 공전 진행(각 증가 — satOrbitPhase)의 반대 접선을 향한다", () => {
    for (const a of [0, 0.7, Math.PI / 2, 2.5, -1.2]) {
      const t = satTailAngle(a);
      // 진행 방향 = d/da (cos a, sin a) = (−sin a, cos a). 꼬리 단위 벡터와 내적 −1.
      const dot = Math.cos(t) * -Math.sin(a) + Math.sin(t) * Math.cos(a);
      expect(dot).toBeCloseTo(-1, 10);
      // 반지름 방향과는 직교(접선).
      expect(Math.cos(t) * Math.cos(a) + Math.sin(t) * Math.sin(a)).toBeCloseTo(0, 10);
    }
    expect(satOrbitPhase(1000, 60000)).toBeGreaterThan(satOrbitPhase(0, 60000)); // 각은 시간에 따라 는다(전제)
  });
});

// 지도 연출 4묶음 A — 공전 속도 ∝ 스타 속도: 주기 = 60s / (1 + 3 × 정규화 속도), 정규화 = 속도 / 꼬리 집합 최댓값.
describe("공전 주기 — satOrbitPeriodMs", () => {
  it("속도 0·꼬리 없음 → 60s, 최대 → 15s, 중간은 그 사이 · 범위 밖은 자른다", () => {
    expect(SAT_ORBIT_BASE_S).toBe(60);
    expect(satOrbitPeriodMs(0, 40)).toBe(60000);
    expect(satOrbitPeriodMs(null, 40)).toBe(60000);
    expect(satOrbitPeriodMs(40, 40)).toBe(15000);
    expect(satOrbitPeriodMs(20, 40)).toBeCloseTo(60000 / 2.5, 6);
    expect(satOrbitPeriodMs(400, 40)).toBe(15000);
    expect(satOrbitPeriodMs(5, 0)).toBe(60000);
  });
});

// 별 빛 정식 — 위성은 종류마다 궤도·주기·방향이 다르다(같이 서서 돌지 않게): 레포 = 스타 속도 규칙(15~60s) · 모델 90s 반대 방향 · 데이터셋 140s.
describe("종류별 공전 — 주기·방향·자리", () => {
  it("모델 90s · 데이터셋 140s(motion 정본) — 레포(최대 60s)보다 느리고, 바깥일수록 느리다", () => {
    expect(SAT_LIGHT_PERIOD_MS).toEqual({ model: SAT_ORBIT_MODEL_MS, dataset: SAT_ORBIT_DATASET_MS });
    expect([SAT_ORBIT_MODEL_MS, SAT_ORBIT_DATASET_MS]).toEqual([90000, 140000]);
    expect(satOrbitPeriodMs(null, 40)).toBeLessThan(SAT_LIGHT_PERIOD_MS.model);
    expect(SAT_LIGHT_PERIOD_MS.model).toBeLessThan(SAT_LIGHT_PERIOD_MS.dataset);
  });
  it("방향 — 모델만 반대(각이 줄어드는 쪽) · 레포는 꼬리 각(satTailAngle)과 같은 방향", () => {
    expect(SAT_LIGHT_DIR).toEqual({ repo: 1, model: -1, dataset: 1 });
  });
  it("모양 ↔ 종류 · 자리 번호(시작 위상 120° 간격) · 글리프 배율 0.8 · 띠 사이 2px", () => {
    expect(SAT_KIND_OF).toEqual({ disc: "repo", square: "model", ring: "dataset" });
    expect(SAT_KIND_INDEX).toEqual({ repo: 0, model: 1, dataset: 2 });
    expect([SAT_LIGHT_GLYPH_MUL, SAT_LIGHT_LANE_GAP_PX]).toEqual([0.8, 2]);
  });
});

describe("graph/comet-color — 혜성(인용 급증)도 Area 색 예산을 먹지 않는다(G-1)", () => {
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
