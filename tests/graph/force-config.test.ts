import { describe, it, expect } from "vitest";
import { nodeRadius, nodeRadiusByCitations } from "@/graph/force-config";

describe("nodeRadiusByCitations — ^0.25 스케일 (07-17 재규격: 저점 상향·상단 분해능)", () => {
  it("미수확(null)은 degree 폴백", () => {
    expect(nodeRadiusByCitations(null, 4)).toBeCloseTo(nodeRadius(4));
  });
  it("저점 7 — 피인용 0(테크니컬 리포트)도 지각 가능한 크기", () => {
    expect(nodeRadiusByCitations(0, 0)).toBeCloseTo(7);
  });
  it("상단 분해능 — 1k와 120k(Attention급)의 반지름 차가 구 로그 스케일(≈7)보다 크다", () => {
    const r1k = nodeRadiusByCitations(1_000, 0);
    const r120k = nodeRadiusByCitations(120_000, 0);
    expect(r120k - r1k).toBeGreaterThan(12);
    expect(r120k).toBeLessThanOrEqual(30); // 상한
  });
  it("단조 증가", () => {
    const r100 = nodeRadiusByCitations(100, 0), r10k = nodeRadiusByCitations(10_000, 0);
    expect(r10k).toBeGreaterThan(r100);
    expect(nodeRadiusByCitations(500_000, 0)).toBeLessThanOrEqual(30);
  });
});

describe("nodeRadius", () => {
  it("degree 0은 최소 반지름 7(주 스케일 저점과 정렬)", () => {
    expect(nodeRadius(0)).toBe(7);
  });
  it("degree가 클수록 반지름이 커진다(sqrt 스케일)", () => {
    expect(nodeRadius(4)).toBeCloseTo(7 + 2 * 2);
    expect(nodeRadius(9)).toBeGreaterThan(nodeRadius(4));
  });
});
