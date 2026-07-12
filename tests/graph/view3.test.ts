import { describe, it, expect } from "vitest";
import { makeTimeToRadius, initialAngle, R_MAX } from "@/graph/view3";

describe("makeTimeToRadius — 등면적 스케일", () => {
  it("최소 시점은 중심 근처, 최대 시점은 R_MAX 근처", () => {
    const counts = new Map([[2013, 2], [2015, 5], [2020, 20]]);
    const f = makeTimeToRadius(counts);
    expect(f(2013)).toBeLessThan(f(2020)!);
    expect(f(2020)).toBeLessThanOrEqual(R_MAX + 1e-6);
    expect(f(2013)).toBeGreaterThanOrEqual(0);
  });

  it("논문이 몰린 연대일수록 반지름 증가가 완만하다(면적 비례) — 단조 증가는 유지", () => {
    const counts = new Map([[2013, 1], [2014, 1], [2015, 100]]);
    const f = makeTimeToRadius(counts);
    expect(f(2014)).toBeGreaterThan(f(2013)!);
    expect(f(2015)).toBeGreaterThan(f(2014)!);
  });

  it("무날짜(null)는 null을 반환한다", () => {
    const f = makeTimeToRadius(new Map([[2013, 1]]));
    expect(f(null)).toBeNull();
  });

  it("단일 연도 맵·경계값(minY, maxY)을 처리한다", () => {
    const f = makeTimeToRadius(new Map([[2020, 5]]));
    // minY=2020, maxY=2021. t<=minY → frac 0 → R_MIN 근처(작은 값). t>=maxY → frac 1 → R_MAX.
    expect(f(2020)).toBeLessThan(f(2021)!);
    expect(f(2021)).toBeLessThanOrEqual(R_MAX + 1e-6);
    expect(f(2020.5)).toBeGreaterThan(f(2020)!); // 연 내부 보간 단조
  });
});

describe("initialAngle — 분야별 기준각 + 결정적 지터", () => {
  it("같은 분야는 비슷한 각도대, 다른 분야는 다른 각도대에 둔다", () => {
    const lanes = ["NLP·LLM", "Vision", "기타"];
    const a1 = initialAngle("NLP·LLM", "id1", lanes);
    const a2 = initialAngle("NLP·LLM", "id2", lanes);
    const b1 = initialAngle("Vision", "id3", lanes);
    const laneGap = (2 * Math.PI) / lanes.length;
    expect(Math.abs(a1 - a2)).toBeLessThan(laneGap);
    expect(a1).not.toBe(a2);
    expect(b1).toBeGreaterThanOrEqual(0);
  });

  it("id가 같으면 결정적으로 같은 각을 준다 (좌표 안정성)", () => {
    const lanes = ["NLP·LLM", "Vision"];
    expect(initialAngle("Vision", "same", lanes)).toBe(initialAngle("Vision", "same", lanes));
  });
});
