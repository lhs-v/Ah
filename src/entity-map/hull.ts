/**
 * 저자 렌즈 껍질의 둥근 볼록 윤곽(스펙 §3 "껍질" · E8) — 순수(DB·네트워크·난수 0).
 *
 * 멤버 원마다 반지름 r + HULL_PAD 원 위의 HULL_DIRS(8)방향 점을 뜨고, 그 점들의 볼록 껍질(view3 `convexHull` 재사용 —
 * 개념 모드와 같은 구현 한 벌)을 구한다. 꼭짓점은 반지름 HULL_ROUND 호로 둥글린다: 꼭짓점을 중심으로 앞 변의
 * 바깥 법선에서 뒤 변의 바깥 법선까지 HULL_ARC_POINTS개 점(= 다각형 ⊕ 원판, 그래서 볼록·포함이 유지된다).
 * 멤버가 하나면 원 근사 HULL_CIRCLE_POINTS점. 경로는 폴리라인이고 클라가 ctx로 직접 닫아 그린다.
 * 좌표를 반올림하지 않는다 — 작은 회전의 호는 점 간격이 0.1px 미만이라 반올림하면 변 방향이 틀어져 볼록이 깨진다.
 * 라벨 기준점 = 최상단 점(y 최소, 동률 x 최소) — 라벨이 껍질 위에 고정되어 배치가 흔들려도 읽힌다.
 */
import { convexHull } from "@/graph/view3";
import { HULL_ARC_POINTS, HULL_CIRCLE_POINTS, HULL_DIRS, HULL_PAD, HULL_ROUND } from "./vocab";
import type { XY } from "./types";

export function hullPath(circles: { x: number; y: number; r: number }[]): XY[] {
  if (circles.length === 0) return [];
  if (circles.length === 1) {
    const c = circles[0];
    const R = c.r + HULL_PAD + HULL_ROUND;
    return Array.from({ length: HULL_CIRCLE_POINTS }, (_, k) => {
      const a = (2 * Math.PI * k) / HULL_CIRCLE_POINTS;
      return { x: c.x + R * Math.cos(a), y: c.y + R * Math.sin(a) };
    });
  }
  const pts: XY[] = [];
  for (const c of circles) {
    for (let k = 0; k < HULL_DIRS; k++) {
      const a = (2 * Math.PI * k) / HULL_DIRS;
      pts.push({ x: c.x + (c.r + HULL_PAD) * Math.cos(a), y: c.y + (c.r + HULL_PAD) * Math.sin(a) });
    }
  }
  const hull = convexHull(pts); // Andrew 단조 사슬 — 수학 좌표계 반시계, 공선 점 제거
  const n = hull.length;
  const out: XY[] = [];
  for (let i = 0; i < n; i++) {
    const prev = hull[(i - 1 + n) % n], v = hull[i], next = hull[(i + 1) % n];
    // 반시계 다각형에서 변 방향 (dx, dy)의 바깥 법선은 (dy, −dx)
    const a1 = Math.atan2(-(v.x - prev.x), v.y - prev.y);
    const a2 = Math.atan2(-(next.x - v.x), next.y - v.y);
    let turn = a2 - a1;
    while (turn < 0) turn += 2 * Math.PI;
    while (turn >= 2 * Math.PI) turn -= 2 * Math.PI;
    for (let k = 0; k < HULL_ARC_POINTS; k++) {
      const a = a1 + (turn * k) / (HULL_ARC_POINTS - 1);
      out.push({ x: v.x + HULL_ROUND * Math.cos(a), y: v.y + HULL_ROUND * Math.sin(a) });
    }
  }
  return out;
}

/** 껍질 라벨 기준점 — 최상단(y 최소, 동률 x 최소). 빈 경로는 원점. */
export function hullLabelAnchor(path: XY[]): XY {
  if (path.length === 0) return { x: 0, y: 0 };
  let best = path[0];
  for (const p of path) if (p.y < best.y || (p.y === best.y && p.x < best.x)) best = p;
  return { x: best.x, y: best.y };
}
