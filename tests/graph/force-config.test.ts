import { describe, it, expect } from "vitest";
import { nodeRadius, nodeRadiusByCitations } from "@/graph/force-config";

describe("nodeRadiusByCitations", () => {
  it("nodeRadiusByCitations — log 스케일, 미수확은 degree 폴백", () => {
    expect(nodeRadiusByCitations(null, 4)).toBeCloseTo(nodeRadius(4)); // 폴백
    expect(nodeRadiusByCitations(0, 0)).toBeCloseTo(4);
    const r100 = nodeRadiusByCitations(100, 0), r10k = nodeRadiusByCitations(10000, 0);
    expect(r10k).toBeGreaterThan(r100);
    expect(nodeRadiusByCitations(150000, 0)).toBeLessThanOrEqual(22); // 상한
  });
});

describe("nodeRadius", () => {
  it("degree 0은 최소 반지름 4", () => {
    expect(nodeRadius(0)).toBe(4);
  });
  it("degree가 클수록 반지름이 커진다(sqrt 스케일)", () => {
    expect(nodeRadius(4)).toBeCloseTo(4 + 2 * 2.5); // 9
    expect(nodeRadius(9)).toBeGreaterThan(nodeRadius(4));
  });
});
