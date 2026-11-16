/**
 * 이동 소형 그래프의 조립·배치(기관 스펙 §8) — **서버에서 한 번 계산해 정적 SVG로 내려보낸다**.
 * /graph의 노드·간선 계약은 무접촉이고 여기 좌표는 이 블록 전용이다.
 * 왜 자체 배치인가(D10 — 스펙 §8 문언 정정): d3-force는 이 저장소의 선언 의존이 아니고(package.json — 이번
 * 사이클 무접촉 파일), react-force-graph-2d가 끌고 온 d3-force-3d는 타입도 없는 전이 의존이라 서버 코드가
 * 기대면 안 된다. 대신 **난수 없는 고정 반복**(황금각 초기 배치 + 인력/척력 N회)으로 결정론을 얻는다 —
 * 같은 입력 같은 좌표가 테스트 핀이고, 반경 함수만 force-config(nodeRadius)를 재사용한다(반경 문법 한 벌).
 */
import { nodeRadius } from "@/graph/force-config";
import { cmpStr } from "@/lib/cmp";
import type { InstitutionFamily } from "@/institutions/family";
import { moversByPair } from "@/institutions/movement";

/* 동률 가르기 — `cmpStr`(@/lib/cmp — UTF-16 코드유닛 비교, 로케일 비교 아님). src/institutions/*와
 *  같은 판단이다: 이 블록의 노드 순서·간선 순서가 곧 좌표라(고정 반복 배치), 로케일에 기대면
 *  같은 입력이 다른 그림을 낸다 — 이 파일의 결정론 약속이 무너진다(T7 최종 리뷰 이월). */

export const MOVEMENT_MAX_NODES = 50;

export type MovementNodeInput = { id: string; slug: string; name: string; papers: number };
export type MovementMoveInput = { fromId: string; toId: string; authorId: string; authorName: string };
/** authors = 그 간선으로 옮긴 **서로 다른 저자**의 이름(툴팁 재료 · 굵기 = 사람 수 — movement.ts moversByPair) */
export type MovementEdge = { from: string; to: string; authors: string[] };
export type MovementGraph = { nodes: MovementNodeInput[]; edges: MovementEdge[] };
export type PlacedNode = MovementNodeInput & { x: number; y: number; r: number };
export type MovementLayout = { width: number; height: number; nodes: PlacedNode[]; edges: MovementEdge[] };

/**
 * "상위로 접기" 토글의 노드 쪽 — 계열 맨 위(family.ts topOf)만 남기고 편수를 **계열 distinct 편수**(familyPapers — 기관 목록의 첫 수,
 * family.ts familyPaperSets)로 바꾼다. 전엔 자식 편수를 더해 두 자식에 걸린 논문을 두 번 셌다(11-16 실DB: Google 59 — distinct 50).
 * 간선 쪽은 같은 칸 열의 접기(movement.ts foldColumns). 맨 위가 목록에 없으면 자기 자신으로 남는다 — 노드가 증발하지 않는다.
 */
export function collapseMovementNodes(
  nodes: readonly MovementNodeInput[], family: Pick<InstitutionFamily, "topOf">, familyPapers: ReadonlyMap<string, number>,
): MovementNodeInput[] {
  const ids = new Set(nodes.map((n) => n.id));
  return nodes
    .filter((n) => { const top = family.topOf(n.id); return top === n.id || !ids.has(top); })
    .map((n) => ({ ...n, papers: familyPapers.get(n.id) ?? n.papers }))
    .sort((a, b) => b.papers - a.papers || cmpStr(a.name, b.name));
}

/** 노드 상한 적용 + 간선 집계(같은 (from,to)의 서로 다른 저자 — 이름은 툴팁 재료). 전부 결정론 정렬. */
export function buildMovementGraph(
  nodes: readonly MovementNodeInput[],
  moves: readonly MovementMoveInput[],
  opts: { maxNodes?: number } = {},
): MovementGraph {
  const kept = [...nodes]
    .sort((a, b) => b.papers - a.papers || cmpStr(a.name, b.name))
    .slice(0, opts.maxNodes ?? MOVEMENT_MAX_NODES);
  const ids = new Set(kept.map((n) => n.id));
  const edges = moversByPair(moves.filter((m) => ids.has(m.fromId) && ids.has(m.toId)), (m) => m.authorId)
    .map((g) => {
      const nameOf = new Map(g.moves.map((m) => [m.authorId, m.authorName] as const));
      return { from: g.fromId, to: g.toId, authors: g.authors.map((id) => nameOf.get(id)!).sort(cmpStr) };
    });
  return { nodes: kept, edges };
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** 고정 반복 배치 — 난수 0. 초기 배치는 황금각 나선(편수 큰 노드가 안쪽), 이후 간선 인력·전역 척력·중심 인력. */
export function layoutMovementGraph(
  g: MovementGraph,
  opts: { width?: number; height?: number; iterations?: number } = {},
): MovementLayout {
  const width = opts.width ?? 840;
  const height = opts.height ?? 320;
  const iterations = opts.iterations ?? 240;
  const n = g.nodes.length;
  if (n === 0) return { width, height, nodes: [], edges: g.edges };
  const cx = width / 2, cy = height / 2;
  const spread = Math.min(width, height) / 2 - 30;
  const pos = g.nodes.map((node, i) => {
    const a = i * GOLDEN;
    const rr = spread * Math.sqrt((i + 0.5) / n);
    return { node, x: cx + rr * Math.cos(a), y: cy + rr * Math.sin(a), r: nodeRadius(node.papers) };
  });
  const index = new Map(pos.map((p, i) => [p.node.id, i]));
  const L = 110; // 간선 목표 길이
  for (let it = 0; it < iterations; it++) {
    const alpha = 1 - it / iterations; // 선형 감쇠 — 마지막 회차는 거의 안 움직인다
    // 척력(모든 쌍 — n ≤ 50이라 1,225쌍 × 240회 ≈ 29만 연산, 서버 렌더 1회에 무시할 비용)
    for (let i = 0; i < pos.length; i++) {
      for (let j = i + 1; j < pos.length; j++) {
        let dx = pos[j].x - pos[i].x, dy = pos[j].y - pos[i].y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1e-6) { dx = (i - j) * 0.01 + 0.01; dy = 0.01; d2 = dx * dx + dy * dy; } // 겹침 탈출도 결정론
        const d = Math.sqrt(d2);
        const f = (2600 / d2) * alpha;
        pos[i].x -= (dx / d) * f; pos[i].y -= (dy / d) * f;
        pos[j].x += (dx / d) * f; pos[j].y += (dy / d) * f;
      }
    }
    // 인력(간선)
    for (const e of g.edges) {
      const a = pos[index.get(e.from)!], b = pos[index.get(e.to)!];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.max(1e-3, Math.hypot(dx, dy));
      const f = ((d - L) / d) * 0.06 * alpha;
      a.x += dx * f; a.y += dy * f; b.x -= dx * f; b.y -= dy * f;
    }
    // 중심 인력(발산 방지)
    for (const p of pos) { p.x += (cx - p.x) * 0.012 * alpha; p.y += (cy - p.y) * 0.012 * alpha; }
  }
  const round = (v: number) => Math.round(v * 100) / 100;
  const nodes = pos.map((p) => ({
    ...p.node,
    x: round(Math.min(width - p.r, Math.max(p.r, p.x))),
    y: round(Math.min(height - p.r, Math.max(p.r, p.y))),
    r: p.r,
  }));
  return { width, height, nodes, edges: g.edges };
}
