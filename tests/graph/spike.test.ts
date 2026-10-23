/**
 * 빛살 문턱(src/graph/fx-scale.ts): 영향력 인용 상위 2%는 긴 빛살, 5%까지는 짧은 빛살. 길이·폭·알파는 별 빛 정식 LIGHT_SPIKE_*.
 */
import { describe, it, expect } from "vitest";
import {
  HALO_BRIGHT_TOP, SPIKE_TOP_LONG, SPIKE_BLUR_PX,
  topThreshold, spikeThresholds, spikeTier,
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

describe("빛살 문턱 값 핀", () => {
  it("값", () => {
    expect([SPIKE_TOP_LONG, HALO_BRIGHT_TOP, SPIKE_BLUR_PX]).toEqual([0.02, 0.05, 1]);
  });
});
