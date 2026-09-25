/**
 * 엔티티 지도 클라이언트의 순수층(엔티티 지도 스펙 §4 · 골격 Task 6). canvas 컴포넌트(entity-map-client.tsx)·범례·카드가
 * 같은 규칙을 읽는 한 벌이다. DOM·canvas·fetch·시계가 없다(시간은 호출자가 elapsedMs로 넘긴다).
 * 그래서 노드 환경 단위 테스트로 전부 검증한다(anchor-ui.ts 관례).
 * "use client" 파일이 아니다. 클라 컴포넌트가 import하는 평범한 모듈이고, import는 vocab·types·edges.cmpStr뿐이다(셋 다 DB 0).
 *
 * - 라벨(E14 · 시인성 묶음 2026-09-25): 충돌 기반 탐욕 배치(placeLabels). 껍질 라벨 상자가 먼저 점유하고, priority(선택·호버·
 *   이웃·ego) → 편수 desc 순으로 후보 R → T → B → L 중 이미 놓인 상자·모든 노드 원과 겹치지 않는 첫 자리를 고른다.
 *   전부 막히면 생략 — R 강제는 forced(선택·호버 노드 자신 · 포커스 뷰 중심)뿐, 이웃은 안 맞으면 생략(이름은 카드).
 *   화면 반지름이 LABEL_MIN_R 미만이면 priority가 아닌 한 생략한다.
 * - 전환(E15): 선 페이드아웃 T_EDGE_FADE → 노드 이동 T_MOVE → 선 페이드인 T_EDGE_FADE 순이다.
 *   노드 이동은 ease-in-out이고 노드별 지연은 min(order·T_STAGGER, T_STAGGER_MAX)이다.
 *   선 알파는 노드와 무관한 전역 값이다. 그래서 페이드인은 최대 지연 기준으로 모든 노드가 도착한 뒤 한 번에 시작한다.
 *   reduced-motion이면 즉시 끝낸다.
 * - 선(E13): 화살촉 대신 출발 굵고 도착 가는 사다리꼴이다. 굵기는 EDGE_W_MIN + √count를 [EDGE_W_MIN, EDGE_W_MAX]로 자른 값이다.
 * - 링(E11): anchorShare를 12시에서 시계 방향으로 나눈다. 0 비율은 호를 만들지 않는다.
 * - ego 포커스 뷰(E3): egoNeighbors = 중심에 닿는 응답 엣지(표시·숨김, 종류 무관)의 반대편과 weight 합.
 *   egoLayout = 중심을 상자 가운데에, 이웃을 weight 순위 EGO_RINGS단계 동심원(강할수록 안쪽)에 원래 방향 그대로 놓는다.
 *   원래 좌표는 건드리지 않는 화면용 임시 좌표다.
 * - 연도 범위(E9): 범위 안 논문만으로 노드 편수·엣지 근거 수·앵커 비율(papers[id].anchorIdx)을 다시 센다. cite는 인용하는 논문 연도, coauthor·move는 그 논문 연도로 판단한다.
 *   연도 없는 논문은 범위가 전체일 때만 센다(기본 전체 보기에서 숫자가 서버 값과 같게).
 */
import {
  EDGE_W_MAX, EDGE_W_MIN, EGO_MIN_GAP, EGO_RINGS, EGO_RING_STEP, LABEL_BOX_PAD, LABEL_MIN_R, LABEL_NODE_PAD, LABEL_PAD_PX,
  T_EDGE_FADE, T_MOVE, T_STAGGER, T_STAGGER_MAX,
} from "@/entity-map/vocab";
import { cmpStr } from "@/entity-map/edges";
import type { EntityEdge, EntityMap, LayoutKind, Lens, XY } from "@/entity-map/types";

export type ScreenNode = { id: string; x: number; y: number; r: number; papers: number }; // 화면 좌표·화면 반지름

/** 전환 전체 길이 — 페이드아웃 + 최대 지연 + 이동 + 페이드인(vocab 값에서 파생). */
export const TRANSITION_TOTAL = T_EDGE_FADE + T_STAGGER_MAX + T_MOVE + T_EDGE_FADE;

export type LabelBox = { x: number; y: number; w: number; h: number }; // 화면 px, (x, y) = 왼쪽 위
export type LabelNode = ScreenNode & { w: number; h: number };           // w·h = 라벨 상자(말줄임 뒤 글자 폭 · 글자 크기 + 2)

/** 노드 라벨 후보 상자 — R(오른쪽, 세로 가운데) → T(위 가운데) → B(아래 가운데) → L(왼쪽). 노드 원과 LABEL_PAD_PX 띄운다. */
export function labelCandidates(n: LabelNode): LabelBox[] {
  const gap = n.r + LABEL_PAD_PX;
  return [
    { x: n.x + gap, y: n.y - n.h / 2, w: n.w, h: n.h },
    { x: n.x - n.w / 2, y: n.y - gap - n.h, w: n.w, h: n.h },
    { x: n.x - n.w / 2, y: n.y + gap, w: n.w, h: n.h },
    { x: n.x - gap - n.w, y: n.y - n.h / 2, w: n.w, h: n.h },
  ];
}

const rectsHit = (a: LabelBox, b: LabelBox): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** 사각형–원 겹침(원 중심에서 사각형 위 가장 가까운 점까지 거리 < 반지름). 맞닿음은 겹침이 아니다. */
const rectCircleHit = (b: LabelBox, cx: number, cy: number, rad: number): boolean => {
  const dx = cx - Math.max(b.x, Math.min(cx, b.x + b.w));
  const dy = cy - Math.max(b.y, Math.min(cy, b.y + b.h));
  return dx * dx + dy * dy < rad * rad;
};
const BUCKET = 100; // 판정 가속 버킷(px) — 내부 구현(근처 칸만 비교). 결과에는 영향이 없다.

/**
 * 충돌 기반 탐욕 라벨 배치(Particle-based labeling·Vega label·Gephi avoidOverlap의 1단계). 반환 = 놓인 라벨의 왼쪽 위(화면 px).
 * 순서: hullLabels(고정 — 먼저 점유) → priority(선택·호버·이웃·ego) → 편수 desc(동률 r desc → id asc). 각 노드는
 * labelCandidates(R → T → B → L) 중 상자(+LABEL_BOX_PAD)가 놓인 상자·자기 외 모든 노드 원(r + LABEL_NODE_PAD)과 겹치지 않는
 * 첫 후보를 채택한다(자기 원은 후보가 이미 LABEL_PAD_PX 띄운다). 전부 실패하면 생략 — opts.forced(선택·호버 노드 자신)만 R을
 * 강제 채택한다(가려져도 이름은 있어야). priority 이웃은 먼저 자리를 고를 뿐 강제는 없다(포커스 뷰에서 이웃 라벨이 R에 겹겹이
 * 쌓이던 문제). r < LABEL_MIN_R는 priority가 아니면 생략. 입력 순서와 무관(결정론).
 * opts.labelable: false인 노드는 라벨을 달지 않지만 장애물(노드 원)로는 남는다(포커스 뷰의 흐린 비이웃).
 * opts.bounds: 후보 상자가 [0, w]×[0, h](캔버스 − 열린 카드) 안에 다 들지 않으면 겹침처럼 버린다(forced의 R 강제는 그대로).
 */
export function placeLabels(
  nodes: LabelNode[], priority: Iterable<string>, hullLabels: LabelBox[] = [],
  opts: { labelable?: (id: string) => boolean; bounds?: { w: number; h: number }; forced?: Iterable<string> } = {},
): Map<string, { x: number; y: number }> {
  const { labelable, bounds } = opts;
  const forced = new Set(opts.forced ?? []);
  const pri = new Set(priority);
  const cellsOf = (b: LabelBox, grow: number): string[] => {
    const out: string[] = [];
    for (let cx = Math.floor((b.x - grow) / BUCKET); cx <= Math.floor((b.x + b.w + grow) / BUCKET); cx++)
      for (let cy = Math.floor((b.y - grow) / BUCKET); cy <= Math.floor((b.y + b.h + grow) / BUCKET); cy++) out.push(`${cx}:${cy}`);
    return out;
  };
  const nodeGrid = new Map<string, number[]>();
  let maxR = 0;
  nodes.forEach((n, i) => {
    const key = `${Math.floor(n.x / BUCKET)}:${Math.floor(n.y / BUCKET)}`;
    nodeGrid.set(key, [...(nodeGrid.get(key) ?? []), i]);
    maxR = Math.max(maxR, n.r);
  });
  const boxGrid = new Map<string, LabelBox[]>();
  const occupy = (b: LabelBox) => {
    for (const c of cellsOf(b, 0)) boxGrid.set(c, [...(boxGrid.get(c) ?? []), b]);
  };
  const free = (b: LabelBox, self: number): boolean => {
    if (bounds && (b.x < 0 || b.y < 0 || b.x + b.w > bounds.w || b.y + b.h > bounds.h)) return false;
    const p = { x: b.x - LABEL_BOX_PAD, y: b.y - LABEL_BOX_PAD, w: b.w + 2 * LABEL_BOX_PAD, h: b.h + 2 * LABEL_BOX_PAD };
    for (const c of cellsOf(p, 0)) for (const q of boxGrid.get(c) ?? []) if (rectsHit(p, q)) return false;
    for (const c of cellsOf(p, maxR + LABEL_NODE_PAD)) {
      for (const i of nodeGrid.get(c) ?? []) {
        if (i === self) continue;
        const n = nodes[i];
        if (rectCircleHit(p, n.x, n.y, n.r + LABEL_NODE_PAD)) return false;
      }
    }
    return true;
  };

  for (const h of hullLabels) occupy(h);
  const order = nodes.map((_, i) => i).sort((a, b) => {
    const na = nodes[a], nb = nodes[b];
    return Number(pri.has(nb.id)) - Number(pri.has(na.id)) || nb.papers - na.papers || nb.r - na.r || cmpStr(na.id, nb.id);
  });
  const out = new Map<string, { x: number; y: number }>();
  for (const i of order) {
    const n = nodes[i];
    const isPri = pri.has(n.id);
    if (out.has(n.id) || (labelable && !labelable(n.id)) || (!isPri && n.r < LABEL_MIN_R)) continue;
    const cands = labelCandidates(n);
    const chosen = cands.find((c) => free(c, i)) ?? (forced.has(n.id) ? cands[0] : null);
    if (!chosen) continue;
    occupy(chosen);
    out.set(n.id, { x: chosen.x, y: chosen.y });
  }
  return out;
}

/** 폭 기준 말줄임 — measure(text) ≤ maxPx면 그대로, 넘으면 뒤에서 한 글자(코드 포인트)씩 줄여 "…"를 붙인다
 *  (끝 공백은 떼고 붙인다). 한 글자도 안 들어가면 "…". measure는 호출자가 준다(클라는 ctx.measureText). */
export function ellipsizePx(text: string, measure: (s: string) => number, maxPx: number): string {
  if (measure(text) <= maxPx) return text;
  const chars = Array.from(text);
  for (let n = chars.length - 1; n > 0; n--) {
    const t = `${chars.slice(0, n).join("").trimEnd()}…`;
    if (measure(t) <= maxPx) return t;
  }
  return "…";
}

/** 굵은 라벨 집합 — 편수 desc·slug asc로 늘어놓고 앞 max(1, round(n·share))개(노드 0이면 빈 집합). */
export function topLabelIds(nodes: { id: string; papers: number; slug: string }[], share: number): Set<string> {
  if (nodes.length === 0) return new Set();
  const k = Math.max(1, Math.round(nodes.length * share));
  const order = [...nodes].sort((a, b) => b.papers - a.papers || cmpStr(a.slug, b.slug));
  return new Set(order.slice(0, k).map((n) => n.id));
}

/** 3차 ease-in-out. 입력은 [0, 1]로 자른다. */
export function easeInOut(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function transitionAt(elapsedMs: number, order: number, reduced: boolean): { edgeAlpha: number; move: number; done: boolean } {
  if (reduced) return { edgeAlpha: 1, move: 1, done: true };
  const t = Math.max(0, elapsedMs);
  const delay = Math.min(Math.max(0, order) * T_STAGGER, T_STAGGER_MAX);
  const move = easeInOut((t - T_EDGE_FADE - delay) / T_MOVE);
  const fadeInStart = T_EDGE_FADE + T_STAGGER_MAX + T_MOVE;
  const edgeAlpha = t < T_EDGE_FADE
    ? 1 - t / T_EDGE_FADE
    : t < fadeInStart ? 0 : Math.min(1, (t - fadeInStart) / T_EDGE_FADE);
  return { edgeAlpha, move, done: t >= TRANSITION_TOTAL };
}

/** 출발 s(폭 wStart) → 도착 t(폭 wEnd) 사다리꼴 [s+, t+, t−, s−]. 법선은 (−dy, dx)/len이고, 길이 0이면 법선 0(퇴화). */
export function taperedQuad(s: XY, t: XY, wStart: number, wEnd: number): [XY, XY, XY, XY] {
  const dx = t.x - s.x;
  const dy = t.y - s.y;
  const len = Math.hypot(dx, dy);
  const nx = len === 0 ? 0 : -dy / len;
  const ny = len === 0 ? 0 : dx / len;
  const hs = wStart / 2;
  const he = wEnd / 2;
  return [
    { x: s.x + nx * hs, y: s.y + ny * hs },
    { x: t.x + nx * he, y: t.y + ny * he },
    { x: t.x - nx * he, y: t.y - ny * he },
    { x: s.x - nx * hs, y: s.y - ny * hs },
  ];
}

export function edgeWidth(count: number): number {
  return Math.min(EDGE_W_MAX, Math.max(EDGE_W_MIN, EDGE_W_MIN + Math.sqrt(Math.max(0, count))));
}

export function ringArcs(share: number[]): { idx: number; start: number; end: number }[] {
  const total = share.reduce((s, v) => s + (v > 0 ? v : 0), 0);
  if (total <= 0) return [];
  const START = -Math.PI / 2;
  const TAU = 2 * Math.PI;
  const out: { idx: number; start: number; end: number }[] = [];
  let acc = 0;
  share.forEach((v, idx) => {
    if (!(v > 0)) return;
    const start = START + (acc / total) * TAU;
    acc += v;
    out.push({ idx, start, end: START + (acc / total) * TAU });
  });
  return out;
}

/** 그린 순서의 역순으로 찾는다(마지막에 그린 노드가 위에 있다). 경계(거리 = r)는 맞은 것으로 본다. */
export function hitTest(nodes: ScreenNode[], px: number, py: number): string | null {
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    const dx = px - n.x;
    const dy = py - n.y;
    if (dx * dx + dy * dy <= n.r * n.r) return n.id;
  }
  return null;
}

export function rangeStats(
  map: EntityMap, range: [number, number],
): { papersByNode: Map<string, number>; countByEdge: Map<string, number>; shareByNode: Map<string, number[]> } {
  const [lo, hi] = range;
  const full = lo <= map.years.min && hi >= map.years.max;
  const inRange = (paperId: string): boolean => {
    const y = map.papers[paperId]?.year ?? null;
    return y == null ? full : y >= lo && y <= hi;
  };
  const K = map.anchors.length;
  const papersByNode = new Map<string, number>();
  const shareByNode = new Map<string, number[]>();
  for (const n of map.nodes) {
    let c = 0;
    let anchored = 0;
    const counts = new Array<number>(K).fill(0);
    for (const p of n.paperIds) {
      if (!inRange(p)) continue;
      c++;
      const k = map.papers[p]?.anchorIdx ?? null;
      if (k != null && k >= 0 && k < K) {
        counts[k]++;
        anchored++;
      }
    }
    papersByNode.set(n.id, c);
    shareByNode.set(n.id, anchored === 0 ? [] : counts.map((x) => x / anchored)); // build의 anchorShare와 같은 규칙
  }
  const countByEdge = new Map<string, number>();
  for (const e of map.edges) {
    let c = 0;
    for (const ev of e.evidence) {
      const pid = "citing" in ev ? ev.citing : ev.paper;
      if (pid == null ? full : inRange(pid)) c++; // 이동 근거 null(현재 소속)은 연도가 없다 — 전체 범위일 때만
    }
    countByEdge.set(edgeKey(e), c);
  }
  return { papersByNode, countByEdge, shareByNode };
}

/** 앵커 비율의 argmax(동률은 앞 index — build의 dominant와 같은 규칙). 빈 배열은 null(잔여). */
export function dominantOf(share: number[]): number | null {
  let best: number | null = null;
  for (let i = 0; i < share.length; i++) if (best === null || share[i] > share[best]) best = i;
  return best;
}

export function neighborsOf(edges: Pick<EntityEdge, "source" | "target">[], id: string): Set<string> {
  const out = new Set<string>();
  for (const e of edges) {
    if (e.source === id && e.target !== id) out.add(e.target);
    else if (e.target === id && e.source !== id) out.add(e.source);
  }
  return out;
}

const TAU = 2 * Math.PI;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5)); // 황금각(≈137.5°) — 좌표 없는 이웃을 순위 순으로 고르게 흩는다
const normAngle = (a: number): number => ((a % TAU) + TAU) % TAU;
const round2 = (v: number): number => Math.round(v * 100) / 100 + 0; // + 0: −0 → 0

/** id에 닿는 엣지(표시·숨김·종류 무관, 자기 자신 제외)의 반대편 노드와 weight 합(양방향 합산). weight desc → id asc. */
export function egoNeighbors(edges: EntityEdge[], id: string): { id: string; weight: number }[] {
  const sum = new Map<string, number>();
  for (const e of edges) {
    const other = e.source === id ? e.target : e.target === id ? e.source : null;
    if (other == null || other === id) continue;
    sum.set(other, (sum.get(other) ?? 0) + e.weight);
  }
  return [...sum].map(([k, w]) => ({ id: k, weight: w })).sort((a, b) => b.weight - a.weight || cmpStr(a.id, b.id));
}

/** 같은 원 위 각도 밀어내기 — 모든 이웃 쌍의 원 위 간격이 gap 이상이 되게 대칭으로 벌린다(각도 배열 제자리 수정).
 *  한 회차: 각도순으로 늘어놓고 가장 넓은 틈에서 원을 끊어 직선으로 편 뒤, 겹치는 이웃을 묶음으로 합쳐
 *  묶음마다 원래 각도의 평균을 가운데로 gap 간격 등분한다(1차원 대칭 해소 — 묶음 평균 방향 보존).
 *  끊은 자리(원의 이음매)에서 새로 겹치면 다음 회차가 다른 틈에서 끊어 푼다. 최대 20회(고정 — 결정론).
 *  원 하나에 다 못 들어가면(n·gap > 2π) 간격을 2π/n으로 낮춘다(균등 분배). */
function spreadOnRing(angles: number[], gap: number): void {
  const n = angles.length;
  if (n < 2) return;
  const g = Math.min(gap, TAU / n);
  const EPS = 1e-9;
  for (let i = 0; i < n; i++) angles[i] = normAngle(angles[i]);
  for (let it = 0; it < 20; it++) {
    const order = angles.map((_, i) => i).sort((a, b) => angles[a] - angles[b] || a - b);
    let cut = 0;
    let widest = angles[order[0]] + TAU - angles[order[n - 1]]; // 이음매 틈
    let narrowest = widest;
    for (let k = 1; k < n; k++) {
      const d = angles[order[k]] - angles[order[k - 1]];
      narrowest = Math.min(narrowest, d);
      if (d > widest) {
        widest = d;
        cut = k;
      }
    }
    if (narrowest >= g - EPS) return;
    const seq = [...order.slice(cut), ...order.slice(0, cut)];
    const val = seq.map((idx, j) => angles[idx] + (j >= n - cut ? TAU : 0)); // 끊은 자리 뒤로 한 바퀴 더해 직선으로
    const clusters: { first: number; count: number; sum: number; start: number }[] = [];
    val.forEach((v, j) => {
      let c = { first: j, count: 1, sum: v, start: v };
      while (clusters.length > 0) {
        const prev = clusters[clusters.length - 1];
        if (prev.start + prev.count * g <= c.start + EPS) break;
        clusters.pop();
        const count = prev.count + c.count;
        const sum = prev.sum + c.sum;
        c = { first: prev.first, count, sum, start: sum / count - ((count - 1) * g) / 2 };
      }
      clusters.push(c);
    });
    for (const c of clusters) for (let k = 0; k < c.count; k++) angles[seq[c.first + k]] = normAngle(c.start + k * g);
  }
}

/**
 * ego 포커스 뷰 좌표(E3). 중심 = 상자 가운데. 이웃은 weight desc(동률 id)로 순위 r을 매겨
 * 단계 = min(EGO_RINGS−1, ⌊r·EGO_RINGS/n⌋), 반지름 = EGO_RING_STEP·(단계+1)에 놓는다.
 * 각도 = 원래 좌표에서 중심 → 이웃 방향(회전감 없음). 중심이나 이웃 좌표가 없으면(또는 겹치면) 순위 × 황금각.
 * 같은 원 위 간격이 EGO_MIN_GAP(원호 px)보다 좁으면 spreadOnRing으로 벌린다. 반환 = 중심 + 이웃만(0.01 반올림).
 */
export function egoLayout(
  center: string, neighbors: { id: string; weight: number }[], pos: Map<string, XY>, box: { w: number; h: number },
): Map<string, XY> {
  const cx = box.w / 2;
  const cy = box.h / 2;
  const out = new Map<string, XY>([[center, { x: round2(cx), y: round2(cy) }]]);
  const list = neighbors.filter((x) => x.id !== center).sort((a, b) => b.weight - a.weight || cmpStr(a.id, b.id));
  const n = list.length;
  if (n === 0) return out;
  const c0 = pos.get(center);
  const rings: { ids: string[]; angles: number[] }[] = Array.from({ length: EGO_RINGS }, () => ({ ids: [], angles: [] }));
  list.forEach((x, r) => {
    const p = pos.get(x.id);
    const dx = p && c0 ? p.x - c0.x : 0;
    const dy = p && c0 ? p.y - c0.y : 0;
    const angle = dx === 0 && dy === 0 ? r * GOLDEN_ANGLE : Math.atan2(dy, dx);
    const ring = rings[Math.min(EGO_RINGS - 1, Math.floor((r * EGO_RINGS) / n))];
    ring.ids.push(x.id);
    ring.angles.push(angle);
  });
  rings.forEach((ring, stage) => {
    const R = EGO_RING_STEP * (stage + 1);
    spreadOnRing(ring.angles, EGO_MIN_GAP / R);
    ring.ids.forEach((id, i) => {
      out.set(id, { x: round2(cx + R * Math.cos(ring.angles[i])), y: round2(cy + R * Math.sin(ring.angles[i])) });
    });
  });
  return out;
}

export function edgeKey(e: Pick<EntityEdge, "source" | "target" | "kind">): string {
  return `${e.kind}:${e.source}>${e.target}`;
}

/** /graph URL 조각. mode=entity는 항상 넣고, 기본값(institution·time)은 생략한다. */
export function entityUrl(lens: Lens, layout: LayoutKind): URLSearchParams {
  const q = new URLSearchParams({ mode: "entity" });
  if (lens !== "institution") q.set("lens", lens);
  if (layout !== "time") q.set("layout", layout);
  return q;
}

/** location.search(선행 ? 허용)에서 렌즈·배치를 읽는다. 모르는 값이나 누락은 기본값이다. */
export function parseEntityUrl(search: string): { lens: Lens; layout: LayoutKind } {
  const q = new URLSearchParams(search);
  return {
    lens: q.get("lens") === "author" ? "author" : "institution",
    layout: q.get("layout") === "force" ? "force" : "time",
  };
}

const FEW: Record<Lens, (n: number) => string> = {
  institution: (n) => `표시할 기관이 ${n}곳뿐입니다 — 문턱(최소 편수)을 낮춰 보세요`,
  author: (n) => `표시할 저자가 ${n}명뿐입니다 — 문턱(최소 편수)을 낮춰 보세요`,
};

/** 빈 상태 문구(스펙 §4). 우선순위는 노드 < 3 → 범위 안 논문 0 → 앵커 0 순이다. 해당 없으면 null이다. inRange = 범위 안 편수가 1 이상인 노드 수(Task 7이 넘긴다 — 0이면 범위 안내). */
export function emptyState(map: EntityMap, inRange: number): string | null {
  if (map.nodes.length < 3) return FEW[map.lens](map.nodes.length);
  if (inRange === 0) return "선택한 연도 범위에 논문이 없습니다 — 범위를 넓혀 보세요";
  if (map.anchors.length === 0) return "앵커를 지정하면 세로축이 생깁니다";
  return null;
}
