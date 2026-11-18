/**
 * 구도 카메라 계산(지도 UX 스펙 §9 — 시안, 켜고 끄며 비교 중) — 순수 모듈(DB·react 무의존, `"use client"` 없음).
 *
 * 카메라 = 장면각 rot + 줌 k + 그래프 좌표의 화면 가운데 (cx, cy). 별 위치는 극좌표(장면각 0 기준)로 받아 돌린다.
 * 화면 좌표(캔버스 CSS px) = 캔버스 가운데 + k × (돌린 별 − (cx, cy)).
 */
import { wrapPi } from "@/graph/singularity";

/** 장면각 0 기준 극좌표 — layout.pos의 baseAngle·baseRadius. */
export type BaseStar = { angle: number; radius: number };
/** 별을 맞춰 넣을 화면 영역(캔버스 CSS px) — 칩 줄·기록 줄·시트를 뺀 자리. */
export type ViewRect = { left: number; top: number; right: number; bottom: number };
export type Camera = { rot: number; k: number; cx: number; cy: number };
export type CanvasSize = { w: number; h: number };

const rotated = (s: BaseStar, rot: number) => ({ x: s.radius * Math.cos(s.angle + rot), y: s.radius * Math.sin(s.angle + rot) });

/** 별의 화면 좌표(캔버스 CSS px). */
export function screenOf(s: BaseStar, cam: Camera, canvas: CanvasSize): { x: number; y: number } {
  const p = rotated(s, cam.rot);
  return { x: canvas.w / 2 + cam.k * (p.x - cam.cx), y: canvas.h / 2 + cam.k * (p.y - cam.cy) };
}

/** 이 방향이 화면 위(바깥 = 위, 시간이 위로 흐른다)로 오는 장면각. */
export function uprightRot(angle: number): number {
  return -Math.PI / 2 - angle;
}

/** 별빛 띠(§10)의 회전 — 이 방향(바깥 = 최근)이 화면 오른쪽 ±tol 안에 들 때까지만 가장 작게 돌린 장면각. 이미 들면 지금 각 그대로.
 *  위로 세우기(uprightRot)는 반 바퀴까지 돌았다(서재 325편 × 하늘 각도 12가지: 중앙 90°, 안 도는 탭 11%) — 이것은 중앙 30°, 33%가 돌지 않는다. */
export function alignRightRot(angle: number, curRot: number, tol: number): number {
  const a = wrapPi(angle + curRot);
  if (Math.abs(a) <= tol) return curRot;
  return curRot + (Math.sign(a) * tol - a);
}

/** 카메라를 판 이동만으로 고쳐 이 별이 영역(안쪽 margin) 안에 들게 — 이미 들면 그대로. 줌 하한에 걸려 별 범위가 영역보다 크면
 *  가운데 맞춤이 고른 별을 시트 밑으로 밀어낼 수 있다(폴드 half 실측) — 고른 별은 늘 보여야 한다. */
export function keepInRect(cam: Camera, star: BaseStar, rect: ViewRect, canvas: CanvasSize, margin: number): Camera {
  const p = screenOf(star, cam, canvas);
  const l = rect.left + margin, r = rect.right - margin, t = rect.top + margin, b = rect.bottom - margin;
  const dx = l > r ? p.x - (rect.left + rect.right) / 2 : p.x < l ? p.x - l : p.x > r ? p.x - r : 0;
  const dy = t > b ? p.y - (rect.top + rect.bottom) / 2 : p.y < t ? p.y - t : p.y > b ? p.y - b : 0;
  if (dx === 0 && dy === 0) return cam;
  return { ...cam, cx: cam.cx + dx / cam.k, cy: cam.cy + dy / cam.k };
}

/** 별들이 영역에 다 들어오는 카메라 — 장면각 rot에서 줌 = 영역 ÷ 별 범위(kMin~kMax로 자른다), 별 범위 가운데가 영역 가운데로. */
export function composeCamera(stars: readonly BaseStar[], rot: number, rect: ViewRect, canvas: CanvasSize, kMin: number, kMax: number): Camera {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const s of stars) {
    const p = rotated(s, rot);
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
  }
  const rw = rect.right - rect.left, rh = rect.bottom - rect.top;
  const fit = Math.min(rw / Math.max(1e-6, x1 - x0), rh / Math.max(1e-6, y1 - y0));
  const k = Math.max(kMin, Math.min(kMax, fit));
  const midX = (x0 + x1) / 2, midY = (y0 + y1) / 2;
  const rectMidX = (rect.left + rect.right) / 2, rectMidY = (rect.top + rect.bottom) / 2;
  return { rot, k, cx: midX - (rectMidX - canvas.w / 2) / k, cy: midY - (rectMidY - canvas.h / 2) / k };
}

/** 이 카메라로 별이 전부 영역 안에 보이는가. */
export function starsFit(stars: readonly BaseStar[], cam: Camera, rect: ViewRect, canvas: CanvasSize): boolean {
  return stars.every((s) => {
    const p = screenOf(s, cam, canvas);
    return p.x >= rect.left && p.x <= rect.right && p.y >= rect.top && p.y <= rect.bottom;
  });
}

/** 그대로 둘까 — 별이 전부 보이고, 맞춘 구도보다 많이 작지 않고(keepRatio), 방향도 크게 어긋나지 않으면(rotTol rad) 움직이지 않는다.
 *  "다 보이면 그대로"만으로는 큰 별자리가 줄여 놓은 줌에 다음 별자리들이 작게 갇혔다. */
export function stayPut(
  stars: readonly BaseStar[], cur: Camera, target: Camera, rect: ViewRect, canvas: CanvasSize,
  opts: { keepRatio: number; rotTol: number },
): boolean {
  return starsFit(stars, cur, rect, canvas) && cur.k >= target.k * opts.keepRatio && Math.abs(wrapPi(target.rot - cur.rot)) <= opts.rotTol;
}

/** 판 이동·줌 비행(van Wijk & Nuij 2003 — d3 interpolateZoom·Mapbox flyTo와 같은 경로, ρ = √2). 장면각은 그대로(from.rot).
 *  멀면 줌을 잠깐 줄여 양쪽이 한 화면에 들게 하고, 가까우면 거의 줄이지 않는다. span = 경로 길이(화면 폭 기준) — 시간은 여기에 비례시킨다.
 *  at(t): t는 0..1(이징은 호출측). */
export function zoomFlight(from: Camera, to: Camera, canvas: CanvasSize): { at: (t: number) => Camera; span: number } {
  const rho = Math.SQRT2, rho2 = 2, rho4 = 4;
  const w0 = canvas.w / from.k, w1 = canvas.w / to.k;
  const dx = to.cx - from.cx, dy = to.cy - from.cy, d2 = dx * dx + dy * dy;
  const cam = (u: number, w: number): Camera => ({ rot: from.rot, k: canvas.w / w, cx: from.cx + u * dx, cy: from.cy + u * dy });
  if (d2 < 1e-6) {
    const S = Math.log(w1 / w0) / rho;
    return { span: Math.abs(S), at: (t) => cam(t, w0 * Math.exp(rho * t * S)) };
  }
  const d1 = Math.sqrt(d2);
  const b0 = (w1 * w1 - w0 * w0 + rho4 * d2) / (2 * w0 * rho2 * d1);
  const b1 = (w1 * w1 - w0 * w0 - rho4 * d2) / (2 * w1 * rho2 * d1);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
  const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
  const S = (r1 - r0) / rho;
  const coshR0 = Math.cosh(r0), sinhR0 = Math.sinh(r0);
  return {
    span: S,
    at: (t) => {
      const s = t * S;
      return cam((w0 / (rho2 * d1)) * (coshR0 * Math.tanh(rho * s + r0) - sinhR0), (w0 * coshR0) / Math.cosh(rho * s + r0));
    },
  };
}

/** 도는 비행의 시간 — 도는 각도에 비례(speed rad/ms), 하한 minMs. */
export function rotationMs(from: Camera, to: Camera, speed: number, minMs: number): number {
  return Math.max(minMs, Math.abs(wrapPi(to.rot - from.rot)) / speed);
}

/** 줌 하한 — 원반(별이 닿는 반지름 rExt) 전체가 여백 margin을 남기고 짧은 변 안에 드는 줌. */
export function minZoomFor(canvas: CanvasSize, rExt: number, margin: number): number {
  const short = Math.min(canvas.w, canvas.h) / 2;
  return Math.max(short - margin, short * 0.25) / Math.max(1, rExt);
}

/** 화면 가운데가 코어에서 떨어질 수 있는 거리(그래프 단위) — 별이 닿는 반지름에서 화면 짧은 변 반의 share만큼 안쪽.
 *  넘어서면 고무줄. 끝까지 끌어도 가장자리 별이 화면에 남고, 확대할수록 넓어진다. */
export function panLimit(k: number, canvas: CanvasSize, rExt: number, share: number): number {
  return Math.max(0, rExt - (Math.min(canvas.w, canvas.h) / 2 / k) * share);
}

/** 고무줄 — 넘은 거리 over를 dim 아래로 눌러 준다(iOS 스크롤의 x·c·d/(d + c·x) 꼴). */
export function rubberBand(over: number, dim: number): number {
  const c = 0.55;
  return (1 - 1 / ((over * c) / dim + 1)) * dim;
}

/** 경계 limit 안이면 null, 밖이면 고무줄을 건 중심. dim = 고무줄이 늘어나는 상한(그래프 단위). */
export function elasticCenter(cx: number, cy: number, limit: number, dim: number): { x: number; y: number } | null {
  const d = Math.hypot(cx, cy);
  if (d <= limit) return null;
  const r = limit + rubberBand(d - limit, dim);
  return { x: (cx / d) * r, y: (cy / d) * r };
}

// ── 상자 카메라(출처 은하수 — 지도 UX 스펙 §13): 계보의 원반 경계(minZoomFor · panLimit · elasticCenter)를 띠 상자로 ─────────────────
/** 그래프 좌표 상자(출처 은하수 venue-sky box). */
export type Box = { x0: number; y0: number; x1: number; y1: number };

/** 직교 좌표 → 장면각 0 기준 극좌표 — 출처(가로 띠, 장면각 없음)에서도 composeCamera·stayPut·keepInRect를 그대로 쓴다. */
export function baseOf(x: number, y: number): BaseStar {
  return { angle: Math.atan2(y, x), radius: Math.hypot(x, y) };
}

/** 상자가 영역에 다 드는 줌. */
export function boxFitZoom(box: Box, rect: ViewRect): number {
  const w = Math.max(1e-6, box.x1 - box.x0), h = Math.max(1e-6, box.y1 - box.y0);
  return Math.min((rect.right - rect.left) / w, (rect.bottom - rect.top) / h);
}

/** 상자 가운데가 영역 가운데에 오는 카메라(줌 k · 장면각 rot — 출처는 장면각을 건드리지 않는다). */
export function boxCamera(box: Box, rect: ViewRect, canvas: CanvasSize, k: number, rot = 0): Camera {
  const mx = (box.x0 + box.x1) / 2, my = (box.y0 + box.y1) / 2;
  return { rot, k, cx: mx - ((rect.left + rect.right) / 2 - canvas.w / 2) / k, cy: my - ((rect.top + rect.bottom) / 2 - canvas.h / 2) / k };
}

/** 이 줌에서 카메라 가운데(cx, cy)가 머물 수 있는 범위(축마다 같은 규칙) — 영역 반폭 h(그래프 단위) · 상자 폭 B:
 *  - 상자가 영역에 들면(B ≤ 2h): 상자가 영역 밖으로 한 점도 나가지 않는 범위 — 은하수 전체가 보이는 줌에서 띠를 끌어도 최근 쪽이 잘리지 않는다
 *    (줌 하한 근처에서는 영역 안에서만 조금 떠다닌다).
 *  - 상자가 영역보다 넓으면(B > 2h): 끝까지 끌었을 때 상자 끝 너머 빈 하늘 e = min((B − 2h)/2, (1 − share)·h) — 넓어질수록 계보 panLimit과 같은 몫
 *    ((1 − share)·h)까지 끝을 볼 여유가 생기고, 처음 넓어질 때는 0에서 이어진다(줌을 조금 당겼다고 띠가 갑자기 밀리지 않게).
 *  범위는 영역이 캔버스 가운데에서 비켜 선 만큼(왼쪽 창 · 오른쪽 카드 · 아래 시트) 옮겨 둔다. 계보 panLimit(원반)의 상자판. */
export function boxPanRange(box: Box, k: number, rect: ViewRect, canvas: CanvasSize, share: number): { x: [number, number]; y: [number, number] } {
  const axis = (b0: number, b1: number, half: number, off: number): [number, number] => {
    const e = Math.max(0, Math.min((b1 - b0 - 2 * half) / 2, (1 - share) * half));
    const lo = b0 + half - e, hi = b1 - half + e;
    return lo <= hi ? [lo - off, hi - off] : [hi - off, lo - off];
  };
  return {
    x: axis(box.x0, box.x1, (rect.right - rect.left) / 2 / k, ((rect.left + rect.right) / 2 - canvas.w / 2) / k),
    y: axis(box.y0, box.y1, (rect.bottom - rect.top) / 2 / k, ((rect.top + rect.bottom) / 2 - canvas.h / 2) / k),
  };
}

/** 범위 밖이면 축마다 고무줄(넘은 거리를 dim 아래로 — rubberBand), 안이면 null. Leaflet maxBoundsViscosity·iOS 스크롤과 같은 저항. */
export function elasticInRange(cx: number, cy: number, range: { x: [number, number]; y: [number, number] }, dim: number): { x: number; y: number } | null {
  const one = (v: number, [lo, hi]: [number, number]) => (v < lo ? lo - rubberBand(lo - v, dim) : v > hi ? hi + rubberBand(v - hi, dim) : v);
  const x = one(cx, range.x), y = one(cy, range.y);
  return x === cx && y === cy ? null : { x, y };
}

/** 범위 안으로 — 손을 떼면 돌아갈 자리. */
export function clampToRange(cx: number, cy: number, range: { x: [number, number]; y: [number, number] }): { x: number; y: number } {
  return { x: Math.min(range.x[1], Math.max(range.x[0], cx)), y: Math.min(range.y[1], Math.max(range.y[0], cy)) };
}

/** 카메라 비행 — 이징 값 e(0..1) → 그때의 카메라. 장면각은 짧은 쪽, 줌은 로그 보간, 도착 화면 가운데에 올 점이 지금 화면 자리에서 가운데로 곧게 간다
 *  (돌면서 옮겨도 그 점을 놓치지 않는다). 장면각은 누적값이라 끝 값이 to.rot와 2π 배수만큼 다를 수 있다. */
export function flightOf(from: Camera, to: Camera): (e: number) => Camera {
  const dRot = wrapPi(to.rot - from.rot);
  const pr = Math.hypot(to.cx, to.cy);
  const pa = Math.atan2(to.cy, to.cx) - to.rot;
  const sx0 = (pr * Math.cos(pa + from.rot) - from.cx) * from.k;
  const sy0 = (pr * Math.sin(pa + from.rot) - from.cy) * from.k;
  return (e) => {
    const rot = from.rot + dRot * e;
    const k = from.k * Math.pow(to.k / from.k, e);
    return { rot, k, cx: pr * Math.cos(pa + rot) - (sx0 * (1 - e)) / k, cy: pr * Math.sin(pa + rot) - (sy0 * (1 - e)) / k };
  };
}
