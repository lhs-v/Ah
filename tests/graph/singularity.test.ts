import { describe, it, expect } from "vitest";
import { makeRadialScale, coreRadius, jitterPhase, jitterAt, R_CORE, R_MAX } from "@/graph/singularity";

describe("makeRadialScale — 파워 압축·지평선 재정규화 (§1.1·1.7)", () => {
  it("t0'=최소연도면 최소→R_CORE, maxYear+1→R_MAX", () => {
    const s = makeRadialScale({ minYear: 2013, maxYear: 2024, horizon: 2013 });
    expect(s.radius(2013)).toBeCloseTo(R_CORE, 6);
    expect(s.radius(2025)).toBeCloseTo(R_MAX, 6);
    // GAMMA=1.35 압축: 중간 연도는 선형보다 안쪽
    const mid = s.radius(2019);
    const linear = R_CORE + (R_MAX - R_CORE) * (2019 - 2013) / 12;
    expect(mid).toBeLessThan(linear);
  });
  it("지평선을 올리면 남은 구간이 재정규화되고 이전 연도는 absorbed", () => {
    const s = makeRadialScale({ minYear: 2013, maxYear: 2024, horizon: 2018 });
    expect(s.isAbsorbed(2016)).toBe(true);
    expect(s.isAbsorbed(2018)).toBe(false);
    expect(s.radius(2018)).toBeCloseTo(R_CORE, 6);
    expect(s.radius(2025)).toBeCloseTo(R_MAX, 6);
  });
});

describe("coreRadius — 흡수 질량", () => {
  it("흡수 0이면 R_CORE, 증가 시 sqrt 성장·1.6배 캡", () => {
    expect(coreRadius(0, 96)).toBeCloseTo(R_CORE);
    expect(coreRadius(48, 96)).toBeCloseTo(R_CORE * Math.sqrt(1.75), 4);
    // 공식 sqrt(1 + 1.5*1)=sqrt(2.5)≈1.5811<1.6 → 캡 미달, 실제값 반영
    expect(coreRadius(96, 96)).toBeCloseTo(R_CORE * Math.sqrt(2.5), 4);
    // 1.6 캡은 absorbed > total 가상 케이스로만 도달 — 캡 자체는 별도 단언
    expect(coreRadius(200, 96)).toBeCloseTo(R_CORE * 1.6, 4); // sqrt(4.125)>1.6 → 캡
  });
});

describe("jitterPhase — 결정적 미세 진동", () => {
  it("같은 id는 같은 위상·주기, 진폭 ≤1.2px", () => {
    const a = jitterPhase("paper-1");
    expect(jitterPhase("paper-1")).toEqual(a);
    expect(a.period).toBeGreaterThanOrEqual(4);
    expect(a.period).toBeLessThanOrEqual(7);
    const { dx, dy } = jitterAt(a, 1234);
    expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(1.2 + 1e-9);
  });
});
