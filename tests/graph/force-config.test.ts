import { describe, it, expect } from "vitest";
import { nodeRadius, nodeRadiusByCitations, forceConfig, linkDistance } from "@/graph/force-config";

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

describe("forceConfig", () => {
  it("노드가 많을수록 반발(charge)이 강해진다(더 음수)", () => {
    expect(forceConfig(50).charge).toBeLessThan(forceConfig(5).charge);
  });
  it("charge는 -30 ~ -400 사이로 클램프된다", () => {
    expect(forceConfig(1).charge).toBeLessThanOrEqual(-30);
    expect(forceConfig(1).charge).toBeGreaterThanOrEqual(-400);
    expect(forceConfig(100000).charge).toBeGreaterThanOrEqual(-400);
  });
  it("노드가 많을수록 중심 인력이 약해진다(더 퍼짐)", () => {
    expect(forceConfig(100).centerStrength).toBeLessThan(forceConfig(5).centerStrength);
    expect(forceConfig(100000).centerStrength).toBeGreaterThanOrEqual(0.02);
  });
  it("collidePadding은 양수 상수", () => {
    expect(forceConfig(10).collidePadding).toBeGreaterThan(0);
  });
});

describe("linkDistance", () => {
  it("semantic: 유사도(weight)가 높을수록 거리가 짧다", () => {
    expect(linkDistance(100, "semantic")).toBeLessThan(linkDistance(60, "semantic"));
  });
  it("semantic 거리는 최소 30", () => {
    expect(linkDistance(100, "semantic")).toBeGreaterThanOrEqual(30);
    expect(linkDistance(200, "semantic")).toBeGreaterThanOrEqual(30); // 이상치도 클램프
  });
  it("citation/wiki는 고정 거리", () => {
    expect(linkDistance(1, "citation")).toBe(linkDistance(99, "citation"));
    expect(linkDistance(5, "wiki")).toBe(linkDistance(1, "wiki"));
  });
});
