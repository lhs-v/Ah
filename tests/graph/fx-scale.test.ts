/**
 * 지도 연출 수치 정본(src/graph/fx-scale.ts) — 별 빛 정식 값 핀(사용자가 폴드에서 시안 11차까지 보고 고른 값). 바꾸려면 스펙 §4.2·§7과 함께.
 *   별 = 점광원 3겹(코어 0.45·5px · 중간 1.2 · 바깥 3.0) · 잔여 별 · 인용 배율 lightSpread · 빛살(문턱 2%/5% · 길이·폭·알파) ·
 *   코마 · 활꼴 · 별자리(1px 직선 + 빛 한 겹 · 별 밝힘) · 떨림·글린트 · 성운(0.40·0.08·[1, 0.5, 0]) · 하늘·선택 링.
 */
import { describe, it, expect } from "vitest";
import {
  HALO_BRIGHT_TOP, SPIKE_TOP_LONG, SPIKE_BLUR_PX, HALO_MY_SKY, HALO_CAUGHT,
  topThreshold, spikeThresholds, spikeTier,
  LIGHT_CORE_R, LIGHT_CORE_MAX_PX, LIGHT_CORE_WHITE, LIGHT_MID_R, LIGHT_MID_SAT, LIGHT_MID_ALPHA,
  LIGHT_OUTER_R, LIGHT_OUTER_ALPHA, LIGHT_INFLUENCE_ADD,
  LIGHT_RESIDUAL_CORE_R, LIGHT_RESIDUAL_CORE_MAX_PX, LIGHT_RESIDUAL_CORE_WHITE, LIGHT_RESIDUAL_MID_SAT,
  LIGHT_SPREAD_FLOOR, LIGHT_R_MIN, LIGHT_R_MAX, lightSpread,
  LIGHT_SPIKE_W, LIGHT_SPIKE_LEN_LONG, LIGHT_SPIKE_LEN_SHORT, LIGHT_SPIKE_ALPHA,
  LIGHT_COMA_CORE_MUL, LIGHT_COMA_MID_MUL, LIGHT_COMA_OUTER_MUL,
  LIGHT_BOW_DIST, LIGHT_BOW_R, LIGHT_BOW_DEG, LIGHT_BOW_W, LIGHT_BOW_ALPHA, LIGHT_BOW_BREATH,
  LIGHT_CST_LINE_W, LIGHT_CST_LINE_ALPHA, LIGHT_CST_GLOW_W, LIGHT_CST_GLOW_ALPHA, LIGHT_CST_MID_MUL, LIGHT_CST_OUTER_MUL, LIGHT_CST_CORE_MUL,
  LIGHT_TWINKLE_CORE_A, LIGHT_TWINKLE_MID, LIGHT_TWINKLE_CORE_A_CST, LIGHT_TWINKLE_MID_CST,
  LIGHT_GLINT_MID_A, LIGHT_GLINT_MID_R, LIGHT_GLINT_SHARE,
  NEBULA_ALPHA_MAX, NEBULA_SIGMA_FRAC, NEBULA_STAGE_ALPHA,
  LIGHT_SKY_TINT, LIGHT_SELECT_RING_W, LIGHT_SELECT_RING_ALPHA,
} from "@/graph/fx-scale";

describe("빛살 분류 — 상위 2% 긴 것 · 5%까지 짧은 것", () => {
  // 논문 200편: 영향력 인용 200, 199, …, 1 → 상위 2% = 4편(≥ 197), 5% = 10편(≥ 191).
  const values = Array.from({ length: 200 }, (_, i) => 200 - i);
  const th = spikeThresholds(values, values.length);
  it("문턱 둘", () => {
    expect(th).toEqual({ long: 197, short: 191 });
  });
  it("단 — 긴 것 4편 · 짧은 것 6편 · 나머지 없음", () => {
    const tiers = values.map((v) => spikeTier(v, th));
    expect(tiers.filter((t) => t === "long").length).toBe(4);
    expect(tiers.filter((t) => t === "short").length).toBe(6);
    expect(spikeTier(190, th)).toBeNull();
    expect(spikeTier(0, th)).toBeNull();
  });
  it("영향력 인용 0은 문턱에 들지 않고(분모에는 센다), 없으면 아무도 못 넘는다", () => {
    expect(topThreshold([0, 0, 5], 3, 0.02)).toBe(5); // ceil(3 × 0.02) = 1번째
    expect(topThreshold([0, 0], 2, 0.05)).toBe(Infinity);
    expect(spikeTier(0, spikeThresholds([0, 0], 2))).toBeNull();
  });
});

describe("별 = 점광원 — 정본 값", () => {
  it("세 겹: 코어 r × 0.45(상한 5px, 흰 쪽 0.45) · 중간 r × 1.2(채도 ×0.85, 알파 0.55) · 바깥 r × 3.0(알파 0.18 + 영향력 0.1)", () => {
    expect([LIGHT_CORE_R, LIGHT_CORE_MAX_PX, LIGHT_CORE_WHITE]).toEqual([0.45, 5, 0.45]);
    expect([LIGHT_MID_R, LIGHT_MID_SAT, LIGHT_MID_ALPHA]).toEqual([1.2, 0.85, 0.55]);
    expect([LIGHT_OUTER_R, LIGHT_OUTER_ALPHA, LIGHT_INFLUENCE_ADD]).toEqual([3, 0.18, 0.1]);
    expect(HALO_MY_SKY).toBe(0.08);
  });
  it("잔여(회색) 별은 코어 0.35·4px·흰 쪽 0.7·중간 채도 0.7", () => {
    expect([LIGHT_RESIDUAL_CORE_R, LIGHT_RESIDUAL_CORE_MAX_PX, LIGHT_RESIDUAL_CORE_WHITE, LIGHT_RESIDUAL_MID_SAT]).toEqual([0.35, 4, 0.7, 0.7]);
  });
  it("인용 배율 lightSpread — r 7 → 0.6 · r 30 → 1 · 범위 밖은 자르고 사이는 선형", () => {
    expect([LIGHT_SPREAD_FLOOR, LIGHT_R_MIN, LIGHT_R_MAX]).toEqual([0.6, 7, 30]);
    expect(lightSpread(7)).toBeCloseTo(0.6, 10);
    expect(lightSpread(30)).toBeCloseTo(1, 10);
    expect(lightSpread(1)).toBeCloseTo(0.6, 10);
    expect(lightSpread(99)).toBeCloseTo(1, 10);
    expect(lightSpread(18.5)).toBeCloseTo(0.8, 10);
  });
  it("빛살: 중심 폭 코어 × 0.4 · 길이 ③ × 0.9(긴 것)/0.6(짧은 것) · 중심 알파 0.45 · 문턱 2%/5% · blur 1", () => {
    expect([LIGHT_SPIKE_W, LIGHT_SPIKE_LEN_LONG, LIGHT_SPIKE_LEN_SHORT, LIGHT_SPIKE_ALPHA]).toEqual([0.4, 0.9, 0.6, 0.45]);
    expect([SPIKE_TOP_LONG, HALO_BRIGHT_TOP, SPIKE_BLUR_PX]).toEqual([0.02, 0.05, 1]);
  });
  it("코마 ①②③ × 1.3·1.3·1.15 · 활꼴(꼭짓점 ② × 1.1 · 곡률 ② × 1.3 · ±70° · 1px · 알파 0.12 · 숨 ×2)", () => {
    expect([LIGHT_COMA_CORE_MUL, LIGHT_COMA_MID_MUL, LIGHT_COMA_OUTER_MUL]).toEqual([1.3, 1.3, 1.15]);
    expect([LIGHT_BOW_DIST, LIGHT_BOW_R, LIGHT_BOW_DEG, LIGHT_BOW_W, LIGHT_BOW_ALPHA, LIGHT_BOW_BREATH]).toEqual([1.1, 1.3, 70, 1, 0.12, 2]);
  });
  it("별자리: 직선 1px·알파 0.6 + 빛 한 겹 3px·0.08 · 별자리 별 ② ×2.0 · ③ ×1.4 · ① ×1.3 · 잡힘 +0.2", () => {
    expect([LIGHT_CST_LINE_W, LIGHT_CST_LINE_ALPHA, LIGHT_CST_GLOW_W, LIGHT_CST_GLOW_ALPHA]).toEqual([1, 0.6, 3, 0.08]);
    expect([LIGHT_CST_MID_MUL, LIGHT_CST_OUTER_MUL, LIGHT_CST_CORE_MUL, HALO_CAUGHT]).toEqual([2, 1.4, 1.3, 0.2]);
  });
  it("떨림: 코어 진폭 0.15(별자리 0.25) · ② ±18%(별자리 ±30%) · 글린트 ② 알파 ×1.5 · 반지름 ×1.15 · 별의 20%", () => {
    expect([LIGHT_TWINKLE_CORE_A, LIGHT_TWINKLE_MID, LIGHT_TWINKLE_CORE_A_CST, LIGHT_TWINKLE_MID_CST]).toEqual([0.15, 0.18, 0.25, 0.3]);
    expect([LIGHT_GLINT_MID_A, LIGHT_GLINT_MID_R, LIGHT_GLINT_SHARE]).toEqual([1.5, 1.15, 0.2]);
  });
  it("성운 알파 상한 0.40 · σ 0.08 · 단계 [1, 0.5, 0] · 하늘 남색 섞음 0.04 · 선택 링 1px·0.8", () => {
    expect([NEBULA_ALPHA_MAX, NEBULA_SIGMA_FRAC]).toEqual([0.4, 0.08]);
    expect([...NEBULA_STAGE_ALPHA]).toEqual([1, 0.5, 0]);
    expect([LIGHT_SKY_TINT, LIGHT_SELECT_RING_W, LIGHT_SELECT_RING_ALPHA]).toEqual([0.04, 1, 0.8]);
  });
});
