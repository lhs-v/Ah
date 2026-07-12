/** 그래프 3.0 순수 뷰 로직 — 나이테 배치. 캔버스 클라이언트는 결과를 그리기만 한다. */

export const R_MAX = 900; // 프런티어(현재) 반지름 (그래프 좌표계)
const R_MIN = 40; // 중심 여백 (2013 논문이 한 점에 뭉치지 않게)

/** 등면적 시간→반지름: 면적(∝r²)이 누적 논문 수에 선형이 되도록 sqrt 매핑.
 * countsByYear: 연도→그 연도 논문 수. 반환 함수는 월값 t를 받아 반지름 반환(무날짜는 null). */
export function makeTimeToRadius(countsByYear: Map<number, number>): (t: number | null) => number | null {
  const years = [...countsByYear.keys()].sort((a, b) => a - b);
  if (years.length === 0) return (t) => (t == null ? null : R_MIN);
  const minY = years[0];
  const maxY = years[years.length - 1] + 1; // 마지막 연도의 끝까지
  const total = [...countsByYear.values()].reduce((a, b) => a + b, 0) || 1;
  // 연도 경계별 누적 비율 — 선형 보간용 앵커
  const cum = new Map<number, number>();
  let acc = 0;
  cum.set(minY, 0);
  for (let y = minY; y <= maxY; y++) {
    acc += countsByYear.get(y) ?? 0;
    cum.set(y + 1, acc / total);
  }
  const fracAt = (t: number): number => {
    if (t <= minY) return 0;
    if (t >= maxY) return 1;
    const lo = Math.floor(t);
    // 가드(t<=minY, t>=maxY)를 통과했으므로 lo∈[minY, maxY-1] — cum엔 minY..maxY 키가 모두 있어
    // 아래 ?? 폴백은 실제로 발동하지 않는다(타입 좁히기용).
    const cLo = cum.get(lo) ?? 0;
    const cHi = cum.get(lo + 1) ?? cLo;
    return cLo + (cHi - cLo) * (t - lo); // 연 내부 선형
  };
  return (t) => {
    if (t == null) return null;
    const frac = fracAt(t);
    return R_MIN + (R_MAX - R_MIN) * Math.sqrt(frac); // sqrt = 등면적
  };
}

/** 문자열 해시(결정적) → [0,1). 좌표 안정성: 같은 id는 항상 같은 지터. */
function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

/** 분야별 기준각 + 결정적 지터. lanes 순서로 원을 등분, 지터는 한 슬롯의 ±40%. */
export function initialAngle(lane: string, id: string, lanes: string[]): number {
  if (lanes.length === 0) return 0;
  const idx = lanes.indexOf(lane);
  const base = idx < 0 ? 0 : (idx / lanes.length) * 2 * Math.PI;
  const slot = (2 * Math.PI) / lanes.length;
  const jitter = (hash01(id) - 0.5) * slot * 0.8;
  return base + jitter;
}

export const COHORT_HALF_YEAR = 0.5; // ±2분기

/** 동시대 코호트: 기준 노드의 t ±0.5년 내 노드 id 집합(자신 포함). 무날짜 기준·대상은 제외. */
export function cohortSet(selfId: string, nodes: { id: string; t: number | null }[]): Set<string> {
  const self = nodes.find((n) => n.id === selfId);
  const out = new Set<string>();
  if (!self || self.t == null) return out;
  for (const n of nodes) {
    if (n.t == null) continue;
    if (Math.abs(n.t - self.t) <= COHORT_HALF_YEAR + 1e-9) out.add(n.id);
  }
  return out;
}

export type Pt = { x: number; y: number };

/** Andrew monotone chain 볼록 껍질. 점 ≤2개는 그대로. 결과는 닫히지 않은 정점 목록. */
export function convexHull(points: Pt[]): Pt[] {
  if (points.length <= 2) return [...points];
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Pt[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}
