/**
 * 저자 렌즈 껍질 윤곽(스펙 §3 "껍질" · E8 · §6)을 검사한다.
 * - 볼록(반시계, 모든 모서리 회전이 같은 방향) · 멤버 원 전부 포함(HULL_PAD 여유)
 * - 라벨 기준점 = 최상단 · 원 1개면 원 근사 · 빈 입력 안전 · 결정론
 */
import { describe, it, expect } from "vitest";
import { hullPath, hullLabelAnchor } from "@/entity-map/hull";
import { HULL_CIRCLE_POINTS, HULL_PAD } from "@/entity-map/vocab";
import type { XY } from "@/entity-map/types";

const cross = (o: XY, a: XY, b: XY) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
/** 반시계 볼록 다각형 안쪽에서 변까지의 거리(음수면 바깥). */
const insideDist = (path: XY[], p: XY) =>
  Math.min(...path.map((a, i) => {
    const b = path[(i + 1) % path.length];
    return cross(a, b, p) / Math.hypot(b.x - a.x, b.y - a.y);
  }));

const CIRCLES = [
  { x: 300, y: 300, r: 11 }, { x: 420, y: 280, r: 9 }, { x: 360, y: 400, r: 15 }, { x: 350, y: 330, r: 8 },
];

describe("hullPath · hullLabelAnchor", () => {
  it("볼록·멤버 원 전부 포함·라벨 최상단", () => {
    const path = hullPath(CIRCLES);
    expect(path.length).toBeGreaterThan(8);
    for (let i = 0; i < path.length; i++) {
      const turn = cross(path[i], path[(i + 1) % path.length], path[(i + 2) % path.length]);
      expect(turn).toBeGreaterThanOrEqual(-1e-6); // 반시계 볼록
    }
    for (const c of CIRCLES) expect(insideDist(path, c)).toBeGreaterThanOrEqual(c.r + HULL_PAD * 0.9);
    const top = hullLabelAnchor(path);
    expect(top.y).toBe(Math.min(...path.map((p) => p.y)));
    expect(top.y).toBeLessThan(Math.min(...CIRCLES.map((c) => c.y - c.r)));
    const tied = path.filter((p) => p.y === top.y);
    expect(top.x).toBe(Math.min(...tied.map((p) => p.x)));
  });

  it("원 1개면 원 근사 16점 · 빈 입력은 빈 경로", () => {
    const one = hullPath([{ x: 100, y: 100, r: 10 }]);
    expect(one).toHaveLength(HULL_CIRCLE_POINTS);
    for (const p of one) expect(Math.hypot(p.x - 100, p.y - 100)).toBeGreaterThan(10 + HULL_PAD);
    expect(hullPath([])).toEqual([]);
    expect(hullLabelAnchor([])).toEqual({ x: 0, y: 0 });
  });

  it("결정론", () => {
    expect(hullPath(CIRCLES)).toEqual(hullPath(CIRCLES));
    expect(hullPath([...CIRCLES].reverse())).toEqual(hullPath(CIRCLES)); // convexHull이 정렬한다
  });
});
