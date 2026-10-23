/**
 * 별자리(지도 UX 스펙 2026-10-23 §1 관측 기록 순회·별자리 · §7 구현 기록) — 순수 모듈(DB·react 무의존, `"use client"` 없음).
 * 지도 클라(graph3-client)는 여기 함수를 부르기만 한다.
 *
 * 밝기 정규화(사용자 2차 피드백): 별이 적은 질문은 선이 너무 옅고 많은 질문은 그물처럼 진해졌다 — 선 알파를 별 수 n의 제곱근에
 * 반비례로 두고 위아래를 막는다. 선 폭은 화면 고정 두 단(n ≤ 8이면 굵게), 별자리 별 후광은 같은 문턱에서 두 단으로 넓힌다.
 * 3차 피드백(사용자 2026-10-23 "별자리 밝기 더 눈에 띄게 · 여전히 초기 성도가 가장 눈에 띈다"): 선 알파를 한 단 올리고(0.9·[0.5, 0.9]),
 * 별자리 별은 후광만이 아니라 **코어도 켜진다**(채움색을 lighter로 한 번 더, 알파 CORE_LIFT). 초기 성도(seed) 세션은 별자리를 아예
 * 그리지 않는다(선·후광 보정·흐림 없음 — 기록 줄과 이름만, tour.ts tourLook) — 그래서 여기 seed 분기는 없다.
 */
import type { SessionKind } from "@/journal/sessions";

/** 정규화 기준 별 수 — 이 수에서 선 알파가 LINE_ALPHA_AT_REF, 선 폭·후광이 굵은 단에서 가는 단으로 넘어간다. */
export const CONSTELLATION_REF_N = 8;
const LINE_ALPHA_AT_REF = 0.9;
const LINE_ALPHA_MIN = 0.5;
const LINE_ALPHA_MAX = 0.9;
/** 선 폭(화면 px) — n ≤ REF · n > REF. */
const LINE_W_FEW = 2;
const LINE_W_MANY = 1.5;
/** 별자리 별 후광 반경 보정 — n ≤ REF · n > REF. */
const HALO_BOOST_FEW = 2.5;
const HALO_BOOST_MANY = 1.8;
/** 별자리 별 코어 밝힘 — 채움색을 lighter 합성으로 이 알파만큼 한 번 더(별이 "켜진다"). */
const CORE_LIFT = 0.25;
/** 초기 성도 별자리 이름 — 시드 세션은 질문이 아니라 서재 첫 덩어리. */
export const SEED_NAME = "초기 성도";

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export type ConstellationStyle = { lineAlpha: number; lineWidth: number; haloBoost: number; coreLift: number };

/** 별 n개 별자리의 선 알파 = clamp(0.9 × √(8/n), 0.5, 0.9) · 선 폭 = n ≤ 8이면 2px 아니면 1.5px(화면 고정) ·
 *  별자리 별 후광 보정 = n ≤ 8이면 ×2.5 아니면 ×1.8 · 코어 밝힘 +0.25. n < 1은 1로 본다. */
export function constellationStyle(n: number): ConstellationStyle {
  const k = Math.max(1, n);
  const few = k <= CONSTELLATION_REF_N;
  return {
    lineAlpha: clamp(LINE_ALPHA_AT_REF * Math.sqrt(CONSTELLATION_REF_N / k), LINE_ALPHA_MIN, LINE_ALPHA_MAX),
    lineWidth: few ? LINE_W_FEW : LINE_W_MANY,
    haloBoost: few ? HALO_BOOST_FEW : HALO_BOOST_MANY,
    coreLift: CORE_LIFT,
  };
}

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

// ── 잇기 변형(지도 연출 4묶음 C — `?lines=line|curve|hull`, 사용자 "실선으로 별자리 잇는 것 말고 다른 방식" — 고르기용) ─────────────
export type ConstellationLines = "line" | "curve" | "hull";
/** `?lines=` 값 → 잇기 방식(모르는 값·없음 = line, 지금 방식). */
export function constellationLinesOf(v: unknown): ConstellationLines {
  return v === "curve" || v === "hull" ? v : "line";
}

type Pt = { x: number; y: number };

/** curve 획 — 트리를 가지마다 한 획으로 나눈다. 첫 획은 뿌리에서 첫 자식을 따라 잎까지, 갈라지는 자리의 다른 자식마다 그 갈림 별에서
 *  잎까지 한 획(간선마다 정확히 한 번 — 뿌리부터 겹쳐 그리면 lighter 빛이 겹친 줄기만 두 배로 밝아진다). 자식 순서 = BFS 순번. 획 순서 = 시작 별의
 *  BFS 순번(같으면 먼저 만난 가지). 별 1개면 획 없음. */
export function constellationStrokes(tree: Pick<ConstellationTree, "seq" | "parent">): string[][] {
  const seq = tree.seq;
  if (seq.length < 2) return [];
  const order = new Map(seq.map((id, i) => [id, i]));
  const children = new Map<string, string[]>();
  for (const id of seq) {
    const p = tree.parent.get(id);
    if (p != null) children.set(p, [...(children.get(p) ?? []), id]);
  }
  for (const list of children.values()) list.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  const strokes: string[][] = [];
  const starts: [string, string][] = [[seq[0], ""]]; // [시작 별, 첫 자식("" = 첫 자식을 따른다)]
  for (let h = 0; h < starts.length; h++) {
    const [from, via] = starts[h];
    const line = [from];
    if (!via) for (const k of (children.get(from) ?? []).slice(1)) starts.push([from, k]); // 뿌리의 다른 가지
    let next = via || children.get(from)?.[0];
    while (next) {
      line.push(next);
      const kids = children.get(next) ?? [];
      for (const k of kids.slice(1)) starts.push([next, k]); // 다른 가지는 이 갈림 별에서 따로
      next = kids[0];
    }
    if (line.length >= 2) strokes.push(line);
  }
  return strokes.sort((a, b) => (order.get(a[0]) ?? 0) - (order.get(b[0]) ?? 0));
}

/** 카디널(Catmull-Rom) 스플라인 — 제어점을 모두 지나는 점열. 접선 m_i = tension × (p_{i+1} − p_{i−1})(양 끝은 자기 자신을 이웃으로),
 *  구간마다 segs 등분(에르미트). tension 0.5 = 표준 Catmull-Rom. 제어점이 1개 이하면 그대로. */
export function catmullRom(pts: readonly Pt[], tension: number, segs: number): Pt[] {
  const n = pts.length;
  if (n < 2) return pts.map((p) => ({ ...p }));
  const s = Math.max(1, Math.round(segs));
  const m = pts.map((_, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    return { x: tension * (b.x - a.x), y: tension * (b.y - a.y) };
  });
  const out: Pt[] = [{ ...pts[0] }];
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[i], p1 = pts[i + 1], m0 = m[i], m1 = m[i + 1];
    for (let k = 1; k <= s; k++) {
      const t = k / s, t2 = t * t, t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
      out.push(k === s ? { ...p1 } : {
        x: h00 * p0.x + h10 * m0.x + h01 * p1.x + h11 * m1.x,
        y: h00 * p0.y + h10 * m0.y + h01 * p1.y + h11 * m1.y,
      });
    }
  }
  return out;
}

/** 점열 길이. */
export function polylineLength(pts: readonly Pt[]): number {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return L;
}

/** 점열 앞에서 길이 len까지(끝점은 보간) — 그리기 애니메이션. len ≥ 전체면 전부, ≤ 0이면 빈 배열. */
export function polylinePrefix(pts: readonly Pt[], len: number): Pt[] {
  if (len <= 0 || pts.length === 0) return [];
  const out: Pt[] = [{ ...pts[0] }];
  let left = len;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d >= left) {
      const f = d > 0 ? left / d : 0;
      out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
      return out;
    }
    out.push({ ...b });
    left -= d;
  }
  return out;
}

/** 별 앞에서 끊긴 곡선(trimSegment의 곡선판) — 점열에서 어느 원(별 중심·반경 = 별 반지름 + 여유) 안에 드는 부분을 걷고 남는 조각들.
 *  경계는 선분-원 교점으로 보간한다(이산 샘플의 들쭉날쭉 없이). 길이 0인 조각은 버린다. */
export function cutAtStars(pts: readonly Pt[], circles: readonly { x: number; y: number; r: number }[]): Pt[][] {
  const inside = (p: Pt) => circles.some((c) => (p.x - c.x) ** 2 + (p.y - c.y) ** 2 < c.r * c.r);
  // a(밖) → b(안) 선분에서 처음 원에 닿는 자리(가장 작은 t).
  const enterT = (a: Pt, b: Pt): number => {
    let best = 1;
    const dx = b.x - a.x, dy = b.y - a.y, A = dx * dx + dy * dy;
    if (A === 0) return 0;
    for (const c of circles) {
      const fx = a.x - c.x, fy = a.y - c.y;
      const B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - c.r * c.r;
      const disc = B * B - 4 * A * C;
      if (disc < 0) continue;
      const t = (-B - Math.sqrt(disc)) / (2 * A);
      if (t >= 0 && t < best) best = t;
    }
    return best;
  };
  const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const out: Pt[][] = [];
  let cur: Pt[] = [];
  const flush = () => { if (cur.length >= 2 && polylineLength(cur) > 0) out.push(cur); cur = []; };
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const pin = inside(p);
    if (i === 0) { if (!pin) cur.push({ ...p }); continue; }
    const q = pts[i - 1];
    const qin = inside(q);
    if (!qin && !pin) cur.push({ ...p });
    else if (!qin && pin) { cur.push(lerp(q, p, enterT(q, p))); flush(); }
    else if (qin && !pin) { cur = [lerp(p, q, enterT(p, q)), { ...p }]; } // 거꾸로 걸어 원을 나서는 자리
  }
  flush();
  return out;
}

/** 볼록 껍질(모노톤 체인, 반시계) — 중복·일직선 점은 걷는다. 점 0~2개면 (중복 걷은) 그대로. */
export function convexHull(pts: readonly Pt[]): Pt[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y).filter((q, i, arr) => i === 0 || q.x !== arr[i - 1].x || q.y !== arr[i - 1].y);
  if (p.length <= 2) return p.map((q) => ({ ...q }));
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Pt[] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  const upper: Pt[] = [];
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)].map((q) => ({ ...q }));
}

/** 둥근 다각형 한 꼭짓점 호의 각 간격(rad) — 15°. */
const HULL_ARC_STEP = Math.PI / 12;

/** hull 변형 — 별들의 볼록 껍질을 pad만큼 부풀린 둥근 다각형(껍질 ⊕ 반경 pad 원, 꼭짓점마다 두 변의 바깥 법선 사이 호). 반시계 점열.
 *  별이 1~2개면 껍질 대신 원: 중심 = 무게중심, 반경 = max(pad × 2, 가장 먼 별까지 + pad)(두 별이 멀면 원이 둘을 다 품게). 일직선 3개 이상은
 *  두 끝점 껍질의 캡슐. */
export function inflatedHull(pts: readonly Pt[], pad: number): Pt[] {
  if (pts.length === 0) return [];
  const circle = (cx: number, cy: number, r: number): Pt[] => {
    const k = Math.ceil((2 * Math.PI) / HULL_ARC_STEP);
    return Array.from({ length: k }, (_, i) => ({ x: cx + Math.cos((i / k) * 2 * Math.PI) * r, y: cy + Math.sin((i / k) * 2 * Math.PI) * r }));
  };
  if (pts.length <= 2) {
    const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length, cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    const far = Math.max(...pts.map((p) => Math.hypot(p.x - cx, p.y - cy)));
    return circle(cx, cy, Math.max(pad * 2, far + pad));
  }
  const h = convexHull(pts);
  if (h.length === 1) return circle(h[0].x, h[0].y, pad * 2);
  const out: Pt[] = [];
  const n = h.length;
  // 반시계 껍질에서 변 a→b의 바깥 법선 = (dy, −dx)/|ab|.
  const normalAng = (a: Pt, b: Pt) => Math.atan2(-(b.x - a.x), b.y - a.y);
  for (let i = 0; i < n; i++) {
    const prev = h[(i - 1 + n) % n], v = h[i], next = h[(i + 1) % n];
    const a0 = normalAng(prev, v);
    let a1 = normalAng(v, next);
    while (a1 < a0) a1 += 2 * Math.PI; // 반시계로 돈다
    const k = Math.max(1, Math.ceil((a1 - a0) / HULL_ARC_STEP));
    for (let j = 0; j <= k; j++) {
      const a = a0 + ((a1 - a0) * j) / k;
      out.push({ x: v.x + Math.cos(a) * pad, y: v.y + Math.sin(a) * pad });
    }
  }
  return out;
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
