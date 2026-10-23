/**
 * 별자리(지도 UX 스펙 2026-10-23 §1 관측 기록 순회·별자리 · §7 구현 기록) — 순수 모듈(DB·react 무의존, `"use client"` 없음).
 * 지도 클라(graph3-client)는 여기 함수를 부르기만 한다.
 *
 * 선은 별 수와 무관하게 가는 직선 한 번(+ 옅은 빛 한 겹 — 수치 fx-scale LIGHT_CST_*), 별자리 별은 별 쪽 빛(②③·코어)이 밝아져서 읽힌다
 * (별 빛 정식 — 지난 밝기 정규화·빛나는 2패스는 별이 도형이던 때의 보정이라 걷었다). 초기 성도(seed) 세션은 별자리를 아예
 * 그리지 않는다(선·흐림 없음 — 기록 줄과 이름만, tour.ts tourLook) — 그래서 여기 seed 분기는 없다.
 */
import type { SessionKind } from "@/journal/sessions";

/** 초기 성도 별자리 이름 — 시드 세션은 질문이 아니라 서재 첫 덩어리. */
export const SEED_NAME = "초기 성도";

/** 지도 위 별자리 이름 — 질문은 라벨, 초기 성도는 `초기 성도 · n편`(선이 없으니 이름이 그 덩어리를 말한다). n = 지도에 보이는 별 수. */
export function constellationTitle(s: { kind: SessionKind; label: string }, n: number): string {
  return s.kind === "seed" ? `${SEED_NAME} · ${n}편` : s.label;
}

/** 별자리 이름(성도 글씨) — 초기 성도는 고정 이름, 나머지는 질문 라벨. */
export function constellationName(s: { kind: SessionKind; label: string }): string {
  return s.kind === "seed" ? SEED_NAME : s.label;
}

// ── 별자리 재료(어느 별 · 어느 실) ─────────────────────────────────────────────────
type End = string | { id?: string };
const idOf = (e: End): string => (typeof e === "string" ? e : String(e.id ?? ""));

export type ConstellationSession = { id: string; atMs: number; paperIds: readonly string[]; revisitIds: readonly string[] };
export type Constellation = {
  sid: string;
  /** 지도에 보이는 이 질문의 별(들어온 순). */
  stars: string[];
  starSet: Set<string>;
  /** 별 → 들어온 순번. */
  order: Map<string, number>;
  /** 이 질문이 다시 본 별(다른 질문의 별 — 점선 원). */
  revisits: Set<string>;
  /** 앞 질문(at이 더 이른)으로 가는 인용 실 — 앞 질문마다 쌍 [인용자(이 질문의 별), 피인용(앞 질문의 별)]. 쌍 수 내림차순(같으면 먼저 만난 순). */
  threads: Thread[];
};
export type Thread = { from: string; pairs: [string, string][] };

/** 질문 하나의 별자리 재료 — 보이는 별만(visible), 인용 실은 cites 링크(source = 인용자)에서 앞 질문으로 가는 쌍을 앞 질문별로 묶는다.
 *  sessionOf = paperId → 그 별이 선 세션 id. */
export function buildConstellation(
  session: ConstellationSession,
  sessions: readonly { id: string; atMs: number }[],
  visible: ReadonlySet<string>,
  links: readonly { source: End; target: End; type?: string }[],
  sessionOf: ReadonlyMap<string, string>,
): Constellation {
  const stars = session.paperIds.filter((id) => visible.has(id));
  const starSet = new Set(stars);
  const at = new Map(sessions.map((s) => [s.id, s.atMs]));
  const pairsBy = new Map<string, [string, string][]>();
  for (const l of links) {
    if (l.type !== undefined && l.type !== "cites") continue;
    const src = idOf(l.source), tgt = idOf(l.target);
    if (!starSet.has(src) || !visible.has(tgt)) continue;
    const from = sessionOf.get(tgt);
    if (!from || from === session.id || (at.get(from) ?? Infinity) >= session.atMs) continue;
    pairsBy.set(from, [...(pairsBy.get(from) ?? []), [src, tgt]]);
  }
  const threads = [...pairsBy].map(([from, pairs]) => ({ from, pairs })).sort((a, b) => b.pairs.length - a.pairs.length);
  return { sid: session.id, stars, starSet, order: new Map(stars.map((id, i) => [id, i])), revisits: new Set(session.revisitIds), threads };
}

// ── 질문 간 흐름(사용자 피드백 — 인용 쌍 직선 대신 흐름 하나) ─────────────────────────────
// 이월: 사용자 2026-10-23 "지금은 필요 없다, 나중에" — 지도는 더 이상 부르지 않는다(곡선·라벨 렌더 제거). 함수·테스트는 되살릴 때를 위해 보존.
/** 문턱 — 인용 쌍 수 ≥ FLOW_MIN_PAIRS 이거나, 이 별자리 별 중 앞 질문의 별을 인용하는 별의 비율 ≥ FLOW_MIN_SHARE. */
export const FLOW_MIN_PAIRS = 5;
export const FLOW_MIN_SHARE = 0.2;
/** 곡선 휨 — 제어점 = 두 중심의 중점에서 수직(진행 방향의 왼쪽, (−dy, dx)) 쪽으로 두 중심 거리 × 이 비율. */
export const FLOW_BEND = 0.15;

export type LineageFlow = {
  from: string; to: string;
  /** 인용 쌍 수. */
  n: number;
  /** `← <앞 질문 이름> · 인용 n`. */
  label: string;
  /** 2차 베지어 — 시작(앞 질문 중심) · 제어점 · 끝(이 별자리 중심). */
  curve: { x0: number; y0: number; cx: number; cy: number; x1: number; y1: number };
};

/** 앞 질문 → 이 질문 흐름 하나. 문턱을 넘는 앞 질문 중 쌍이 가장 많은 것(같으면 threads 순) — 없거나 중심을 모르면 null.
 *  session.starCount = 이 별자리 별 수(지도에 보이는 것), threads[i].name = 앞 질문 이름(constellationName), centroids = 세션 id → 중심. */
export function lineageFlow(
  session: { id: string; starCount: number },
  threads: readonly (Thread & { name: string })[],
  centroids: ReadonlyMap<string, { x: number; y: number }>,
): LineageFlow | null {
  let pick: (Thread & { name: string }) | null = null;
  for (const t of threads) {
    const citing = new Set(t.pairs.map(([src]) => src)).size;
    const pass = t.pairs.length >= FLOW_MIN_PAIRS || (session.starCount > 0 && citing / session.starCount >= FLOW_MIN_SHARE);
    if (pass && (!pick || t.pairs.length > pick.pairs.length)) pick = t;
  }
  if (!pick) return null;
  const a = centroids.get(pick.from), b = centroids.get(session.id);
  if (!a || !b) return null;
  const dx = b.x - a.x, dy = b.y - a.y;
  return {
    from: pick.from, to: session.id, n: pick.pairs.length,
    label: `← ${pick.name} · 인용 ${pick.pairs.length}`,
    curve: { x0: a.x, y0: a.y, cx: (a.x + b.x) / 2 - dy * FLOW_BEND, cy: (a.y + b.y) / 2 + dx * FLOW_BEND, x1: b.x, y1: b.y },
  };
}

// ── 잇는 선(최소 신장 트리)과 그리는 순서(BFS) ─────────────────────────────────────────
export type ConstellationTree = {
  /** 그리는 순서 — 트리 BFS(뿌리 = 가장 먼저 들어온 별, 자식은 들어온 순). */
  seq: string[];
  /** 별 → 트리 부모(뿌리는 없음). 선 하나 = 부모 → 그 별. */
  parent: Map<string, string>;
  /** 별 → seq 순번. */
  order: Map<string, number>;
};

/** 별자리 선 = 그 질문 별들의 **최소 신장 트리**(Prim, 유클리드 — 별 ≤ 백 단위라 O(n²)). ids는 들어온 순(첫 별이 뿌리), xs·ys는 같은 순의 좌표.
 *  카메라 변환은 닮음(회전 없는 확대·평행이동)이라 그래프 좌표 트리와 화면 좌표 트리가 같다. 거리가 같으면 앞 순번이 이긴다(결정적). */
export function constellationTree(ids: readonly string[], xs: readonly number[], ys: readonly number[]): ConstellationTree {
  const m = ids.length;
  const inTree = new Uint8Array(m);
  const best = new Float64Array(m).fill(Infinity);
  const from = new Int32Array(m).fill(-1);
  const parent = new Map<string, string>();
  const children: number[][] = ids.map(() => []);
  if (m > 0) best[0] = 0;
  for (let it = 0; it < m; it++) {
    let u = -1;
    for (let i = 0; i < m; i++) if (!inTree[i] && (u < 0 || best[i] < best[u])) u = i;
    inTree[u] = 1;
    if (from[u] >= 0) { parent.set(ids[u], ids[from[u]]); children[from[u]].push(u); }
    for (let v = 0; v < m; v++) {
      if (inTree[v]) continue;
      const d = (xs[u] - xs[v]) ** 2 + (ys[u] - ys[v]) ** 2;
      if (d < best[v]) { best[v] = d; from[v] = u; }
    }
  }
  const seq: string[] = [];
  if (m > 0) {
    const q = [0];
    for (let h = 0; h < q.length; h++) {
      const u = q[h];
      seq.push(ids[u]);
      for (const v of children[u].sort((a, b) => a - b)) q.push(v);
    }
  }
  return { seq, parent, order: new Map(seq.map((id, i) => [id, i])) };
}

/** 별 앞에서 끊긴 간선(성도 관습 — 선이 별을 관통하지 않는다): a → b 선분의 양 끝을 ra·rb만큼 안쪽으로 당긴다.
 *  남는 길이가 없으면(|ab| ≤ ra + rb) null — 그리지 않는다. 좌표·반지름은 같은 단위(호출측 것). */
export function trimSegment(
  a: { x: number; y: number }, b: { x: number; y: number }, ra: number, rb: number,
): { x0: number; y0: number; x1: number; y1: number } | null {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len <= ra + rb) return null;
  const ux = dx / len, uy = dy / len;
  return { x0: a.x + ux * ra, y0: a.y + uy * ra, x1: b.x - ux * rb, y1: b.y - uy * rb };
}

/** 별자리 그리기 간격 — 별 하나당 drawMs/n, 최소 minStepMs(motion TOUR_STEP_MIN_MS). BFS j번째 별의 선은 [(j−1)·step, j·step]에 그려진다. */
export function constellationStep(n: number, drawMs: number, minStepMs: number): number {
  return Math.max(minStepMs, drawMs / Math.max(1, n));
}

// ── 별자리 별 라벨 겹침(지도 연출 4묶음 D — 사용자 "이을 때 논문 제목이 너무 겹친다") ─────────────────────────────
export type LabelRect = { x0: number; y0: number; x1: number; y1: number };

/** 라벨 사각형 겹침 검사(greedy) — 우선순위 내림차순으로(같으면 앞 순번) 하나씩 두고, 이미 놓인 사각형과 겹치면 숨긴다. 각 사각형은 사방으로
 *  pad만큼 부풀려 잰다(둘 사이 최소 간격 = 2·pad). 반환 = rects와 같은 순의 보임 여부. 좌표계는 호출측 것(화면 CSS px). */
export function placeLabels(rects: readonly LabelRect[], priority: readonly number[], pad = 0): boolean[] {
  const idx = rects.map((_, i) => i).sort((a, b) => (priority[b] ?? 0) - (priority[a] ?? 0) || a - b);
  const shown = rects.map(() => false);
  const placed: LabelRect[] = [];
  for (const i of idx) {
    const r = rects[i];
    const q = { x0: r.x0 - pad, y0: r.y0 - pad, x1: r.x1 + pad, y1: r.y1 + pad };
    if (placed.some((o) => q.x0 < o.x1 && q.x1 > o.x0 && q.y0 < o.y1 && q.y1 > o.y0)) continue;
    placed.push(q);
    shown[i] = true;
  }
  return shown;
}

// ── 이름 자리(성도 글씨) ─────────────────────────────────────────────────────────
/** 후보 고리 수 · 고리당 방향 수 — 무게중심에서 gap 간격 고리 × 12방(12시부터 시계 방향, 가까운 고리부터). */
export const NAME_RINGS = 12;
export const NAME_DIRS = 12;
export type NameSpot = { ring: number; dir: number; x: number; y: number };

/** 이름 상자(w×h, 가운데 정렬)가 어느 막는 원(중심·반경 — 별 반지름 + 여유)과도 겹치지 않는 첫 자리. 지난 자리(prev)가 아직 비었으면
 *  그대로(떨림 방지). 빈 자리가 없으면 무게중심 위 가장 먼 고리(겹침 허용). 좌표계는 호출측 것(화면 CSS px). */
export function pickNameSpot(
  cx: number, cy: number, w: number, h: number, gap: number,
  blockers: readonly { x: number; y: number; r: number }[],
  prev?: { ring: number; dir: number } | null,
): NameSpot {
  const spot = (ring: number, dir: number): NameSpot => {
    const a = (dir / NAME_DIRS) * 2 * Math.PI - Math.PI / 2;
    return { ring, dir, x: cx + Math.cos(a) * ring * gap, y: cy + Math.sin(a) * ring * gap };
  };
  const free = (p: NameSpot) =>
    blockers.every((b) => b.x < p.x - w / 2 - b.r || b.x > p.x + w / 2 + b.r || b.y < p.y - h / 2 - b.r || b.y > p.y + h / 2 + b.r);
  if (prev) { const p = spot(prev.ring, prev.dir); if (free(p)) return p; }
  for (let ring = 0; ring <= NAME_RINGS; ring++) {
    for (let dir = 0; dir < (ring === 0 ? 1 : NAME_DIRS); dir++) {
      const p = spot(ring, dir);
      if (free(p)) return p;
    }
  }
  return spot(NAME_RINGS, 0);
}
