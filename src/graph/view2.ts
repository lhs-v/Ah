import type { G2Link, G2Node } from "./query2";
import { LANES, type Lane } from "./lanes";

/** 그래프 2.0 화면 로직 — 순수 함수만. 캔버스 클라이언트는 여기 결과를 그리기만 한다. */

export const X_PER_YEAR = 140; // 시간축 밀도 (px/년, 그래프 좌표계)
export const LANE_GAP = 130; // 레인 중심 간격
const T0 = 2013; // 코퍼스 시작 연도 — 원점

export const timeToX = (t: number): number => (t - T0) * X_PER_YEAR;

/** 줌 배율 → 눈금 간격(년). 확대하면 분기(0.25년) 눈금 (스펙 §5: 분기 해상도). */
export const tickStep = (globalScale: number): number => (globalScale >= 1.5 ? 0.25 : 1);

const laneIndex = new Map(LANES.map((l, i) => [l, i] as const));
export const laneCenterY = (lane: Lane): number => (laneIndex.get(lane) ?? LANES.length) * LANE_GAP;

export type BandPoint = { x: number; halfWidth: number };
export type LaneBand = { lane: Lane; points: BandPoint[] };

/** 레인별 분기 밀도 밴드 — 폭이 그 분기의 논문 수에 비례(스트림그래프 내장, 스펙 §5).
 * 이웃 분기와 1:2:1 스무딩으로 성운처럼 부드럽게. 개념·무날짜 노드는 집계 제외. */
export function laneBands(nodes: G2Node[]): LaneBand[] {
  const byLane = new Map<Lane, Map<number, number>>();
  for (const n of nodes) {
    if (n.kind !== "paper" || n.t == null) continue;
    const q = Math.round(n.t * 4) / 4;
    const m = byLane.get(n.lane) ?? new Map<number, number>();
    m.set(q, (m.get(q) ?? 0) + 1);
    byLane.set(n.lane, m);
  }
  const out: LaneBand[] = [];
  for (const [lane, m] of byLane) {
    const qs = [...m.keys()].sort((a, b) => a - b);
    if (qs.length === 0) continue;
    const points: BandPoint[] = [];
    for (let q = qs[0]; q <= qs[qs.length - 1] + 1e-9; q += 0.25) {
      const key = Math.round(q * 4) / 4;
      const c = m.get(key) ?? 0;
      const prev = m.get(Math.round((q - 0.25) * 4) / 4) ?? 0;
      const next = m.get(Math.round((q + 0.25) * 4) / 4) ?? 0;
      const smooth = (prev + 2 * c + next) / 4;
      // 레인 침범 방지: 밀집 분기(LLM 2024~25 등)에서도 이웃 레인과 14px 거터 확보
      points.push({ x: timeToX(q), halfWidth: Math.min(smooth * 9, LANE_GAP * 0.45) });
    }
    out.push({ lane, points });
  }
  return out;
}

/** 검색 디밍: 시드에서 k-홉 이내 노드 집합. 시드 없으면 null(디밍 미적용).
 * 엣지 타입 무관 무방향 탐색 — "건너 건너"의 직관 (스펙 §6, Obsidian 로컬 그래프 관행). */
export function dimSet(
  nodes: G2Node[],
  links: G2Link[],
  seeds: Set<string>,
  depth: number,
): Set<string> | null {
  if (seeds.size === 0) return null;
  const adj = new Map<string, string[]>();
  const push = (a: string, b: string) => {
    if (!adj.has(a)) adj.set(a, []);
    adj.get(a)!.push(b);
  };
  for (const l of links) {
    push(l.source, l.target);
    push(l.target, l.source);
  }
  const visible = new Set(seeds);
  let frontier = [...seeds];
  for (let d = 0; d < depth; d++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const nb of adj.get(id) ?? []) {
        if (!visible.has(nb)) {
          visible.add(nb);
          next.push(nb);
        }
      }
    }
    frontier = next;
  }
  return visible;
}

/** 시냅스 발화: 클릭 노드에서 directed cites를 과거 방향으로 BFS — 레벨별 [source,target] 목록.
 * 애니메이션은 레벨 순서로 펄스를 흘린다 (스펙 §6). visited 가드로 순환 종료 보장.
 * 동월·무날짜 cites(directed:false)는 의도적으로 제외 — 방향 미상 엣지에 펄스를 쏘면
 * 잘못된 방향의 혈통을 그릴 수 있다. 확실한 방향만 발화한다. */
export function firingPath(startId: string, links: G2Link[], maxDepth: number): [string, string][][] {
  const out: [string, string][][] = [];
  const bySource = new Map<string, G2Link[]>();
  for (const l of links) {
    if (l.type !== "cites" || !l.directed) continue;
    if (!bySource.has(l.source)) bySource.set(l.source, []);
    bySource.get(l.source)!.push(l);
  }
  const visited = new Set([startId]);
  let frontier = [startId];
  for (let d = 0; d < maxDepth && frontier.length > 0; d++) {
    const level: [string, string][] = [];
    const next: string[] = [];
    for (const id of frontier) {
      for (const l of bySource.get(id) ?? []) {
        level.push([l.source, l.target]);
        if (!visited.has(l.target)) {
          visited.add(l.target);
          next.push(l.target);
        }
      }
    }
    if (level.length > 0) out.push(level);
    frontier = next;
  }
  return out;
}
