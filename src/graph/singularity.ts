// 특이점 지도 공간 문법(스펙 §1) — 전부 순수. 위치=정보(고정), 움직임=전이.
import { type VenueLane } from "./venue-lanes";
export const R_CORE = 90;
export const R_MAX = 900;
export const GAMMA = 1.35; // 과거 압축(>1): 오래된 연대 촘촘, 최근 넓게

export type RadialScale = {
  radius: (year: number) => number;      // horizon 미만은 R_CORE로 클램프
  isAbsorbed: (year: number) => boolean; // year < horizon
  horizon: number;
};

export function makeRadialScale(o: { minYear: number; maxYear: number; horizon: number }): RadialScale {
  const h = Math.min(Math.max(o.horizon, o.minYear), o.maxYear - 1);
  const top = o.maxYear + 1; // 프런티어 동형(기존 교훈)
  const span = top - h;
  return {
    horizon: h,
    isAbsorbed: (y) => y < h,
    radius: (y) => {
      const t = Math.min(Math.max((y - h) / span, 0), 1);
      return R_CORE + (R_MAX - R_CORE) * t ** GAMMA;
    },
  };
}

/** 흡수 질량 → 코어 표시 반경. sqrt 성장, 1.6배 캡(§1.7). */
export function coreRadius(absorbed: number, total: number): number {
  if (total <= 0) return R_CORE;
  return R_CORE * Math.min(1.6, Math.sqrt(1 + 1.5 * (absorbed / total)));
}

/** 결정적 진동 파라미터 — id 해시로 위상·주기(4~7s). 렌더는 jitterAt로 좌표 오프셋. */
export type Jitter = { phase: number; period: number };
export function jitterPhase(id: string): Jitter {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  const u = (h >>> 0) / 4294967295;
  const v = ((h >>> 16) & 0xffff) / 65535;
  return { phase: u * Math.PI * 2, period: 4 + v * 3 };
}
export function jitterAt(j: Jitter, tMs: number): { dx: number; dy: number } {
  const w = (tMs / 1000 / j.period) * Math.PI * 2 + j.phase;
  return { dx: Math.cos(w) * 0.85, dy: Math.sin(w * 0.83) * 0.85 }; // hypot ≤ ~1.2
}

/** Area 전수 순열 seriation(6개=720) — 인접(원형) Area 간 flow 합 최대. 첫 원소 고정으로 회전 동치 제거.
 * 8개 이상이면 greedy 최근접 이웃으로 전환(시작=총 flow 최대 Area, 매 단계 현재 끝과 flow 최대 미방문 append). */
export function seriateAreas(areaNames: string[], flows: Map<string, number>): string[] {
  if (areaNames.length <= 2) return [...areaNames];
  const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const flowBetween = (a: string, b: string) => flows.get(key(a, b)) ?? 0;

  // greedy 최근접 이웃: 8개 이상
  if (areaNames.length > 7) {
    // 시작점 = 총 flow 합 최대 Area
    const totalFlow = (name: string) => areaNames.reduce((s, o) => s + (o !== name ? flowBetween(name, o) : 0), 0);
    const start = areaNames.reduce((best, n) => totalFlow(n) > totalFlow(best) ? n : best, areaNames[0]);
    const visited = new Set<string>([start]);
    const order = [start];
    while (order.length < areaNames.length) {
      const cur = order[order.length - 1];
      let nextBest = "";
      let nextFlow = -1;
      for (const n of areaNames) {
        if (visited.has(n)) continue;
        const f = flowBetween(cur, n);
        if (f > nextFlow) { nextFlow = f; nextBest = n; }
      }
      if (!nextBest) {
        // 동점 없이 미방문 중 첫 번째
        for (const n of areaNames) { if (!visited.has(n)) { nextBest = n; break; } }
      }
      visited.add(nextBest);
      order.push(nextBest);
    }
    return order;
  }

  const [first, ...rest] = areaNames;
  let best: string[] = areaNames;
  let bestScore = -1;
  const perm = (arr: string[], acc: string[]) => {
    if (!arr.length) {
      const order = [first, ...acc];
      let s = 0;
      for (let i = 0; i < order.length; i++) s += flowBetween(order[i], order[(i + 1) % order.length]);
      if (s > bestScore) { bestScore = s; best = order; }
      return;
    }
    for (let i = 0; i < arr.length; i++) perm([...arr.slice(0, i), ...arr.slice(i + 1)], [...acc, arr[i]]);
  };
  perm(rest, []);
  return best;
}

export type SectorSpan = { start: number; span: number; areaName: string };
const GAP = (2 * Math.PI) / 180;
const MIN_SPAN = (4 * Math.PI) / 180;

/** Area 순서에 따라 Task 소섹터 배치 — 폭=count 비례(최소 4°), Area 사이 갭 2°. */
export function buildSectors(
  areaOrder: string[],
  tasks: Map<string, { areaName: string; count: number }>,
): { areas: Map<string, SectorSpan>; tasks: Map<string, SectorSpan> } {
  const byArea = new Map<string, { slug: string; count: number }[]>();
  for (const a of areaOrder) byArea.set(a, []);
  for (const [slug, t] of tasks) byArea.get(t.areaName)?.push({ slug, count: t.count });
  for (const list of byArea.values()) list.sort((a, b) => b.count - a.count || a.slug.localeCompare(b.slug));
  const totalCount = Math.max(1, [...tasks.values()].reduce((s, t) => s + t.count, 0));
  const avail = Math.PI * 2 - GAP * areaOrder.length;
  const taskCount = tasks.size;
  // 오버플로 가드: taskCount × MIN_SPAN > avail이면 유효 최소폭을 avail/taskCount로 낮춤
  const effectiveMin = taskCount * MIN_SPAN > avail ? avail / taskCount : MIN_SPAN;
  // 1차 비례 폭 → 최소 폭 부족분을 큰 태스크에서 회수(비례 축소)
  const rawSpans = new Map<string, number>();
  for (const [slug, t] of tasks) rawSpans.set(slug, (t.count / totalCount) * avail);
  const deficit = [...rawSpans].reduce((s, [, w]) => s + Math.max(0, effectiveMin - w), 0);
  const surplusTotal = [...rawSpans].reduce((s, [, w]) => s + Math.max(0, w - effectiveMin), 0) || 1;
  const spanOf = (slug: string) => {
    const w = rawSpans.get(slug)!;
    return w < effectiveMin ? effectiveMin : w - (deficit * (w - effectiveMin)) / surplusTotal;
  };
  const areas = new Map<string, SectorSpan>();
  const taskSectors = new Map<string, SectorSpan>();
  let cursor = -Math.PI / 2; // 12시 시작(기존 자오선 문법)
  for (const a of areaOrder) {
    const list = byArea.get(a)!;
    const areaStart = cursor;
    for (const { slug } of list) {
      const span = spanOf(slug);
      taskSectors.set(slug, { start: cursor, span, areaName: a });
      cursor += span;
    }
    areas.set(a, { start: areaStart, span: cursor - areaStart, areaName: a });
    cursor += GAP;
  }
  return { areas, tasks: taskSectors };
}

/** 바리센트릭 3회 — 부모(grade 가중) 평균각으로 끌고 소섹터 클램프. 초기값=소섹터 내 균등(제목순). */
export function assignAngles(
  nodes: { id: string; taskSlug: string; year: number; title: string }[],
  parents: Map<string, { id: string; grade: number }[]>,
  taskSectors: Map<string, SectorSpan>,
): Map<string, number> {
  const angles = new Map<string, number>();
  const byTask = new Map<string, typeof nodes>();
  for (const n of nodes) {
    if (!byTask.has(n.taskSlug)) byTask.set(n.taskSlug, []);
    byTask.get(n.taskSlug)!.push(n);
  }
  for (const [slug, list] of byTask) {
    const sec = taskSectors.get(slug);
    if (!sec) continue;
    list.sort((a, b) => a.title.localeCompare(b.title));
    list.forEach((n, i) => angles.set(n.id, sec.start + ((i + 0.5) / list.length) * sec.span));
  }
  for (let iter = 0; iter < 3; iter++) {
    for (const n of nodes) {
      const ps = parents.get(n.id);
      const sec = taskSectors.get(n.taskSlug);
      if (!ps?.length || !sec) continue;
      // 벡터평균(±π 이음매 견고): Σ w·(cosθ, sinθ) 후 atan2
      let wsum = 0, sx = 0, sy = 0;
      for (const p of ps) {
        const pa = angles.get(p.id);
        if (pa == null) continue;
        const w = Math.max(1, p.grade);
        wsum += w; sx += Math.cos(pa) * w; sy += Math.sin(pa) * w;
      }
      if (!wsum) continue;
      const target = Math.atan2(sy / wsum, sx / wsum);
      const clamped = Math.min(Math.max(target, sec.start), sec.start + sec.span);
      angles.set(n.id, (angles.get(n.id)! + clamped) / 2); // 절반 이동 — 진동 방지
    }
  }
  return angles;
}

export type EdgeLod = "L0" | "L1" | "L2";
export function edgeLod(zoom: number, firing: boolean): EdgeLod {
  if (firing) return "L2";
  if (zoom < 0.5) return "L0";
  if (zoom < 1.4) return "L1";
  return "L2";
}

/** L2 개별 간선 — 중간 반지름에서 Δθ 25% 회전 편향한 2차 베지어("과거로의 낙하"). */
export function spiralPath(s: { x: number; y: number }, t: { x: number; y: number }) {
  const rs = Math.hypot(s.x, s.y), rt = Math.hypot(t.x, t.y);
  const as = Math.atan2(s.y, s.x), at = Math.atan2(t.y, t.x);
  let dA = at - as;
  while (dA > Math.PI) dA -= Math.PI * 2;
  while (dA < -Math.PI) dA += Math.PI * 2;
  const rm = (rs + rt) / 2;
  const am = as + dA * 0.5 + (dA === 0 ? 0.08 : dA * 0.25); // 축퇴(동각)도 미세 편향
  return { c: { x: Math.cos(am) * rm, y: Math.sin(am) * rm } };
}

/** L0 — Area 쌍(무방향) 집계. 두께 2*log2(1+n). */
export function bundleGroups(links: { sourceArea: string; targetArea: string }[]) {
  const m = new Map<string, number>();
  for (const l of links) {
    if (!l.sourceArea || !l.targetArea || l.sourceArea === l.targetArea) continue;
    const k = l.sourceArea < l.targetArea ? `${l.sourceArea}|${l.targetArea}` : `${l.targetArea}|${l.sourceArea}`;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m].map(([pair, n]) => ({ pair, n, width: 2 * Math.log2(1 + n) }));
}

// ═══════════════════════════════════════════════════════════════════════════
// 모드 배치 3종 (E-2 §1.6) — 전부 순수·결정적. geneology(기본)는 buildSectors/assignAngles가,
// cluster·actor·concept는 아래 함수가 사전 계산해 Map<id,{x,y}>로 고정 좌표를 낸다. 전환은 클라가 lerp.
// ═══════════════════════════════════════════════════════════════════════════
export type XY = { x: number; y: number };
const CLUSTER_R_MAX = R_MAX * 0.85; // 군집 반지름 상한(프런티어 여백 — 라벨·hull 잘림 방지)

/** 결정적 안정화 — 벡터를 첫 비영 성분 부호로 정렬(파워 이터레이션 부호 모호성 제거). */
function signStabilize(v: number[]): number[] {
  for (const c of v) {
    if (Math.abs(c) > 1e-12) return c < 0 ? v.map((x) => -x) : v;
  }
  return v;
}

/** 대칭행렬 A(공분산)에 대한 주고유벡터 — 파워 이터레이션 iters회. 초기값 결정적(균등). */
function powerIter(cov: number[][], iters: number, deflate: number[] | null): number[] {
  const d = cov.length;
  if (d === 0) return [];
  let v = new Array<number>(d).fill(1 / Math.sqrt(d));
  for (let it = 0; it < iters; it++) {
    // w = cov · v
    const w = new Array<number>(d).fill(0);
    for (let i = 0; i < d; i++) {
      let s = 0;
      for (let j = 0; j < d; j++) s += cov[i][j] * v[j];
      w[i] = s;
    }
    // 1차 성분 제거(deflation) — 2번째 성분 추출 시 첫 고유벡터 방향 사영 제거.
    if (deflate) {
      let dot = 0;
      for (let i = 0; i < d; i++) dot += w[i] * deflate[i];
      for (let i = 0; i < d; i++) w[i] -= dot * deflate[i];
    }
    let norm = 0;
    for (const c of w) norm += c * c;
    norm = Math.sqrt(norm);
    if (norm < 1e-12) break; // 축퇴 — 현 v 유지
    for (let i = 0; i < d; i++) v[i] = w[i] / norm;
  }
  return signStabilize(v);
}

/** 임베딩 PCA 2성분(파워 이터레이션 30회) → 반지름 정규화 → 이웃 끌림 3회(각 15% 이동).
 * embeddings: id→벡터(동일 차원 가정, 다르면 최소 차원으로 절단). neighbors: id→이웃 id 목록(레포·개념 공유).
 * 반환 좌표는 결정적·고정. 클러스터는 사전 계산 1회 후 불변(§1.2 위치=정보). */
export function clusterLayout(embeddings: Map<string, number[]>, neighbors: Map<string, string[]>): Map<string, XY> {
  const ids = [...embeddings.keys()];
  const out = new Map<string, XY>();
  if (ids.length === 0) return out;
  const dim = Math.min(...ids.map((id) => embeddings.get(id)!.length));
  if (dim === 0) { for (const id of ids) out.set(id, { x: 0, y: 0 }); return out; }
  // 중심화(평균 0)
  const mean = new Array<number>(dim).fill(0);
  for (const id of ids) { const v = embeddings.get(id)!; for (let j = 0; j < dim; j++) mean[j] += v[j]; }
  for (let j = 0; j < dim; j++) mean[j] /= ids.length;
  const centered = ids.map((id) => { const v = embeddings.get(id)!; return Array.from({ length: dim }, (_, j) => v[j] - mean[j]); });
  // 공분산(dim×dim) = (1/N) Σ x xᵀ
  const cov = Array.from({ length: dim }, () => new Array<number>(dim).fill(0));
  for (const x of centered) for (let i = 0; i < dim; i++) { const xi = x[i]; if (xi === 0) continue; for (let j = 0; j < dim; j++) cov[i][j] += xi * x[j]; }
  for (let i = 0; i < dim; i++) for (let j = 0; j < dim; j++) cov[i][j] /= ids.length;
  const pc1 = powerIter(cov, 30, null);
  const pc2 = powerIter(cov, 30, pc1);
  // 사영 → 2D
  const proj = centered.map((x) => {
    let a = 0, b = 0;
    for (let j = 0; j < dim; j++) { a += x[j] * pc1[j]; b += x[j] * pc2[j]; }
    return { x: a, y: b };
  });
  // 반지름 정규화: 최대 반지름을 CLUSTER_R_MAX로 스케일(중심 보존).
  let maxR = 0;
  for (const p of proj) maxR = Math.max(maxR, Math.hypot(p.x, p.y));
  const scale = maxR > 1e-9 ? CLUSTER_R_MAX / maxR : 1;
  ids.forEach((id, i) => out.set(id, { x: proj[i].x * scale, y: proj[i].y * scale }));
  // 이웃 끌림 3회 — 각 반복에서 이웃 평균으로 15% 이동(사전 계산·결정적).
  for (let iter = 0; iter < 3; iter++) {
    const next = new Map<string, XY>();
    for (const id of ids) {
      const cur = out.get(id)!;
      const ns = (neighbors.get(id) ?? []).filter((nid) => out.has(nid));
      if (ns.length === 0) { next.set(id, cur); continue; }
      let mx = 0, my = 0;
      for (const nid of ns) { const p = out.get(nid)!; mx += p.x; my += p.y; }
      mx /= ns.length; my /= ns.length;
      next.set(id, { x: cur.x + (mx - cur.x) * 0.15, y: cur.y + (my - cur.y) * 0.15 });
    }
    for (const id of ids) out.set(id, next.get(id)!);
  }
  return out;
}

const ACTOR_BAND_MID = 600, ACTOR_BAND_HALF = 180; // 피인용 순위 밴드 600±180(§1.6)

/** 조직별 그룹 배치 — 조직 각도=소속 논문 계보 각도(원형) 평균, 반지름=피인용 내림 순위 밴드(600±180).
 * nodes: {id, citationCount}. orgOf: id→조직명(없으면 "무소속"). angles: id→계보 각도(geneology 모드 각). */
export function actorLayout(
  nodes: { id: string; citationCount: number | null }[],
  orgOf: Map<string, string>,
  angles: Map<string, number>,
): Map<string, XY> {
  const out = new Map<string, XY>();
  if (nodes.length === 0) return out;
  const UNAFFILIATED = "무소속";
  // 조직 → 소속 논문
  const byOrg = new Map<string, { id: string; citationCount: number | null }[]>();
  for (const n of nodes) {
    const org = orgOf.get(n.id) || UNAFFILIATED;
    const arr = byOrg.get(org) ?? [];
    arr.push(n);
    byOrg.set(org, arr);
  }
  // 조직 각도 = 소속 논문 계보 각도 원형 평균(각 없으면 0). 조직 목록 정렬(결정적).
  const orgAngle = new Map<string, number>();
  for (const [org, members] of byOrg) {
    let sx = 0, sy = 0, cnt = 0;
    for (const m of members) { const a = angles.get(m.id); if (a != null) { sx += Math.cos(a); sy += Math.sin(a); cnt++; } }
    orgAngle.set(org, cnt > 0 ? Math.atan2(sy, sx) : 0);
  }
  // 피인용 전역 순위(내림) — 밴드 반지름 매핑(1위=가장 안쪽 600−180, 꼴찌=600+180).
  const ranked = [...nodes].sort((a, b) => (b.citationCount ?? -1) - (a.citationCount ?? -1));
  const rankOf = new Map<string, number>();
  ranked.forEach((n, i) => rankOf.set(n.id, i));
  const n1 = Math.max(1, nodes.length - 1);
  // 조직 내 각 분산(같은 조직 논문이 한 점에 겹치지 않게 소폭 부채꼴 — 결정적, 제목 대신 id 순).
  for (const [org, members] of byOrg) {
    const base = orgAngle.get(org)!;
    const sorted = [...members].sort((a, b) => a.id.localeCompare(b.id));
    const spread = Math.min(0.5, 0.08 * Math.max(0, sorted.length - 1)); // 최대 ±0.25rad
    sorted.forEach((m, i) => {
      const frac = sorted.length > 1 ? i / (sorted.length - 1) - 0.5 : 0;
      const a = base + frac * spread;
      const rank = rankOf.get(m.id) ?? 0;
      const r = ACTOR_BAND_MID - ACTOR_BAND_HALF + (rank / n1) * (2 * ACTOR_BAND_HALF);
      out.set(m.id, { x: Math.cos(a) * r, y: Math.sin(a) * r });
    });
  }
  return out;
}

const CONCEPT_HUB_R = 420, CONCEPT_RING_R = 70; // 허브 원 반지름·논문 위성 링 반지름(§1.6)

/** 개념(메서드) 허브 배치 — top12 메서드를 반지름 420 원에 등간격 허브로, 논문=소속 허브 주위 링.
 * 다중 소속은 허브 벡터들의 가중(균등) 평균 방향에 배치. top12 메서드 없는 논문은 배치 제외(반환에서 누락).
 * nodes: {id}. methodsOf: paperId→메서드 slug 목록. top12: 상위 12 메서드 slug(등장 순=허브 배치 순). */
export function conceptLayout(
  nodes: { id: string }[],
  methodsOf: Map<string, string[]>,
  top12: string[],
): Map<string, XY> {
  const out = new Map<string, XY>();
  if (top12.length === 0) return out;
  // 허브 위치: 등간격(12시 시작). 허브 id = "method:{slug}".
  const hubAngle = new Map<string, number>();
  top12.forEach((slug, i) => {
    const a = -Math.PI / 2 + (i / top12.length) * Math.PI * 2;
    hubAngle.set(slug, a);
    out.set(`method:${slug}`, { x: Math.cos(a) * CONCEPT_HUB_R, y: Math.sin(a) * CONCEPT_HUB_R });
  });
  const hubSet = new Set(top12);
  // 허브별 논문 배치 순번(링 위 등간격 분산 — 결정적, id 순).
  const hubMembers = new Map<string, string[]>();
  for (const n of nodes) {
    const ms = (methodsOf.get(n.id) ?? []).filter((m) => hubSet.has(m));
    if (ms.length === 0) continue; // top12 메서드 없는 논문 제외
    // 대표 허브(첫 소속) 기준 링 분산 그룹핑.
    const primary = ms[0];
    const arr = hubMembers.get(primary) ?? [];
    arr.push(n.id);
    hubMembers.set(primary, arr);
  }
  for (const [, arr] of hubMembers) arr.sort();
  for (const n of nodes) {
    const ms = (methodsOf.get(n.id) ?? []).filter((m) => hubSet.has(m));
    if (ms.length === 0) continue;
    // 가중 평균각(원형): 소속 허브 방향 벡터 균등 합.
    let sx = 0, sy = 0;
    for (const m of ms) { const a = hubAngle.get(m)!; sx += Math.cos(a); sy += Math.sin(a); }
    const meanA = Math.atan2(sy, sx);
    // 링 오프셋: 대표 허브 그룹 내 순번으로 허브 중심 주위 소각 분산.
    const grp = hubMembers.get(ms[0]) ?? [n.id];
    const idx = grp.indexOf(n.id);
    const ringA = grp.length > 1 ? (idx / grp.length) * Math.PI * 2 : 0;
    const hx = Math.cos(meanA) * CONCEPT_HUB_R, hy = Math.sin(meanA) * CONCEPT_HUB_R;
    out.set(n.id, { x: hx + Math.cos(ringA) * CONCEPT_RING_R, y: hy + Math.sin(ringA) * CONCEPT_RING_R });
  }
  return out;
}

// (구 ghostAngle(유령 소환 각도, F-1 §6.6 ②)은 07-16 사용자 결정(유령 기능 제거)으로 삭제.)

// ═══════════════════════════════════════════════════════════════════════════
// 출처 지도 배치(스펙 §venueLayout·v2 재설계 R1·R2, 07-19) — 순수·결정적.
//   x=시간 정규화(원점 중심), y=진짜 스트림그래프(시점별 누적·경계 공유·원점 중심).
// ═══════════════════════════════════════════════════════════════════════════
// 미상 존 x = width 대비 비율(-0.06 → timeMin(0.04)보다 왼쪽). xOf에서 *width - width/2로 중심화.
const VENUE_UNDATED_X = -0.06;
// 미상(t=null) 논문의 bin 키 — 실연도 bin과 겹치지 않는 sentinel.
const VENUE_UNDATED_BIN = Number.NEGATIVE_INFINITY;
// v5: 별의 bin 내 x 소분산 반경 = 인접 bin 간격의 이 비율(±). 별이 연도 열에 세로 일직선으로 겹치지 않고
//   구름처럼 퍼진다(사용자 07-20 "세로 동일 부자연"). 면적(venueGeom)은 계속 bin 중심 x 앵커라 spline은 매끈.
//   0.34면 인접 두 bin 별 구름이 서로 겹치지 않음(0.5 미만이면 열 중심 사이 안 침범).
export const VENUE_STAR_XJITTER = 0.34;

/** 출처 지도 배치 — 순수·결정적. v2(진짜 스트림 + 원점 중심, 07-19 재설계 R1·R2).
 *
 * ▛ 좌표계(v2 변경 — 다음 Task R3~R8 렌더 통일이 반드시 알 것) ▟
 *  v1은 x:0~width·y:0~height(1사분면)라 계보 원점(0,0)에서 전환 시 우하단 쏠림이 있었다.
 *  v2는 **원점 중심**: 반환 좌표가
 *    x ∈ [-width/2, +width/2]  (미상 존은 그보다 더 왼쪽, 대략 -width/2 - 0.06*width),
 *    y ∈ [-height/2, +height/2] (스트림 총 두께가 height 미만인 bin은 그 안쪽).
 *  계보(0,0)와 같은 중심 → 전환 시 제자리에서 펼쳐진다.
 *  ⚠ graph3-client의 venuePos·drawVenueChrome·클릭 판정·흐름 좌표는 이 새 좌표계를 전제로
 *    재정합해야 한다(v1의 xOf=(0.04~0.96)*width·y=0~height 하드코딩 가정은 더는 유효하지 않음).
 *    시그니처(venueLayout(nodes, lanes, opts)→Map<id,XY>)·opts(timeMin/timeMax/width/height)는 불변.
 *
 * ▛ 스트림 알고리즘(R1 — 시점별 누적·경계 공유·서로 밀림) ▟
 *  - x = t를 [timeMin,timeMax]로 정규화 후 원점 중심화. t 없는 논문은 왼쪽 "미상" 존.
 *  - y = 각 시간 bin(연도 단위)에서 레인들을 **그해 실제 편수만큼만** 위→아래 누적(경계 공유).
 *    레인 순서 = lanes 순(unpublished 맨 아래). 고정 대역 예약 없음 → 위 레인이 얇은 해엔
 *    아래 레인이 위로 당겨져 빈 공간 0. 논문의 y =
 *      (그 bin에서 자기보다 위 레인들의 편수 합) + (자기 레인 그 bin 내 자기 순번).
 *  - 전역 정규화: 전 시점 통틀어 "한 시점 최대 총편수"(maxTotal = max over bins of Σlane count)를
 *    height에 매핑 → 한 편의 세로 두께 perPaper = height/maxTotal(전역 상수). 편수 많은 시점은
 *    두껍고(총 두께 = 그 bin 총편수*perPaper) 적은 시점은 얇음(스트림 두께 대비).
 *  - 중심화: 각 bin의 총 두께를 세로로 원점 중심 정렬(총 두께의 절반만큼 위로 올림) →
 *    y 평균이 0 근처. bin 내부 레인 순서(unpublished 아래)는 유지.
 *  - 같은 레인·같은 bin 논문은 결정적 순번(id 정렬)으로 세로 배치 + id 해시 소분산(슬롯 내).
 *
 * 결정성: 전량 순수·id 정렬/해시. 0나눗셈(span·maxTotal·count) 방어. 빈 입력·전 논문 동일 시점 방어.
 * lanes가 비면 빈 Map 반환(호출자가 buildVenueLanes 결과를 넘겨 전 논문 커버 보장). */
export function venueLayout(
  nodes: { id: string; venueSlug: string | null; t: number | null }[],
  lanes: VenueLane[],
  opts: { timeMin: number; timeMax: number; width: number; height: number },
): Map<string, XY> {
  const out = new Map<string, XY>();
  if (lanes.length === 0) return out;
  const { timeMin, timeMax, width, height } = opts;
  const span = Math.max(1e-9, timeMax - timeMin);
  const nodeById = new Map(nodes.map((x) => [x.id, x] as const));
  // FNV-1a 0~1 해시(id 기반 결정적 소분산 — jitterPhase와 동일 알고리즘·정규화로 균일 분포)
  const hash01 = (s: string) => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0) / 4294967295;
  };
  // x: [timeMin,timeMax]→[0.04,0.96]*width 후 원점 중심(-width/2). 미상은 그보다 왼쪽.
  //   ⚠ 인자는 **bin(연 정수) 또는 null** — 연속 t가 아님. 별의 x가 venueGeom 면적의 그 bin x와
  //   정확히 일치해야(버그1 원인A: 2024.5 같은 연속 t로 x를 내면 2024 면적 오른쪽으로 튐).
  //   같은 해 논문은 같은 x 열. venueGeom.xOf(b === UNDATED ? null : b)와 문자 그대로 동일 식.
  const xOf = (bin: number | null) =>
    (bin == null
      ? VENUE_UNDATED_X * width
      : (((bin - timeMin) / span) * 0.92 + 0.04) * width) - width / 2;
  // 시간 bin 키: 연도 단위(Math.floor). t 없으면 미상 sentinel bin(왼쪽 미상 존에 대응).
  const binOf = (t: number | null) => (t == null ? VENUE_UNDATED_BIN : Math.floor(t));
  // 인접 bin 한 칸의 x 폭 = (1/span)*0.92*width. 별 소분산 반경 = 그 폭 * VENUE_STAR_XJITTER.
  //   span=0(전 논문 동년)이면 폭 0 → 소분산 0(안전). 미상 존은 소분산 없음(단일 열 유지).
  const binStepX = (1 / span) * 0.92 * width;
  const starXJitterR = binStepX * VENUE_STAR_XJITTER;
  // v5 별의 x: bin 중심(면적과 같은 열) + id 해시 결정적 소분산(±starXJitterR). 세로 일직선 해소.
  //   미상(t=null)은 소분산 없음(왼쪽 단일 미상 열 유지). 면적(venueGeom)은 bin 중심만 앵커라 spline 불변.
  const starX = (id: string, t: number | null) => {
    if (t == null) return xOf(null);
    const cx = xOf(Math.floor(t));
    return cx + (hash01(id + "|x") - 0.5) * 2 * starXJitterR;
  };

  const laneKey = (l: VenueLane) => (l.kind === "named" ? `named:${l.slug}` : l.kind); // minor·unpublished는 단일 레인

  // 1) (레인, bin)별 논문을 결정적 순번(id 정렬)으로 집계.
  //    laneBinIds: laneKey → (bin → id[](정렬)). binTotal: bin → 그 시점 총편수(Σ 레인).
  const laneBinIds = new Map<string, Map<number, string[]>>();
  const binTotal = new Map<number, number>();
  for (const lane of lanes) {
    const key = laneKey(lane);
    const byBin = new Map<number, string[]>();
    for (const id of lane.ids) {
      const b = binOf(nodeById.get(id)?.t ?? null);
      const arr = byBin.get(b);
      if (arr) arr.push(id);
      else byBin.set(b, [id]);
    }
    for (const [b, ids] of byBin) {
      ids.sort();
      binTotal.set(b, (binTotal.get(b) ?? 0) + ids.length);
    }
    laneBinIds.set(key, byBin);
  }

  // 2) 전역 정규화: 한 시점 최대 총편수 → height에 매핑. perPaper = height/maxTotal(전역 상수).
  //    편수 많은 시점 총 두께 = 그 bin 총편수*perPaper(최대 시점은 height 꽉 참).
  let maxTotal = 0;
  for (const c of binTotal.values()) if (c > maxTotal) maxTotal = c;
  const perPaper = height / Math.max(1, maxTotal); // 한 편의 세로 두께

  // 3) 각 bin에서 레인을 그해 편수만큼 위→아래 누적(경계 공유·대역 예약 없음).
  //    bin 총 두께를 원점 중심 정렬(-총두께/2부터 시작) → y 평균 ≈ 0.
  //    논문 y = (자기보다 위 레인들 편수 합)*perPaper + (자기 레인 내 순번 + 0.5)*perPaper + 중심 오프셋.
  //    (레인 순서 = lanes 순, unpublished 맨 아래. 순번은 id 정렬 = 결정적.)
  for (const lane of lanes) {
    const key = laneKey(lane);
    const byBin = laneBinIds.get(key)!;
    for (const [b, ids] of byBin) {
      const total = binTotal.get(b) ?? ids.length; // 이 시점 총편수(모든 레인)
      const binTop = -(total * perPaper) / 2; // 이 시점 스택 상단(원점 중심 정렬)
      // 이 레인보다 위(lanes 순 앞) 레인들이 이 bin에서 차지한 편수 합 = 이 레인 세그먼트 시작 오프셋.
      //   (venueGeom의 above·yTop·yBot 산식과 문자 그대로 동일 — 별이 자기 레인 면적 두께 안에 든다.)
      let above = 0;
      for (const upper of lanes) {
        if (laneKey(upper) === key) break; // 자기 도달 → 중단(자기 위만 합산)
        above += laneBinIds.get(laneKey(upper))!.get(b)?.length ?? 0;
      }
      // 이 레인·이 bin 면적 세그먼트 [yTop, yBot](venueGeom과 동일: yTop=binTop+above*perPaper,
      //   yBot=yTop+cnt*perPaper). 별의 y+jitter를 이 대역 안으로 클램프해 면적 밖으로 안 튐(버그2 원인B).
      const cnt = ids.length;
      const segTop = binTop + above * perPaper;
      const segBot = segTop + cnt * perPaper;
      // v6(07-20): 세그먼트 경계 여백. spline(중점 quadratic)이 얇은 밴드에서 raw 경계 안쪽으로 파고들어도
      //   별이 곡선 밖으로 안 보이게, 별을 세그먼트 경계에서 이만큼 안으로 물린다. 0.5→0.9로 상향(면적은
      //   이제 raw = 확대 안 함, 겹침 0). 단 세그 두께 절반 상한(얇은 밴드는 자동 축소 = 중앙 고정).
      //   ⚠ 세그먼트 전체가 아니라 "별의 슬롯"을 기준으로 적용해야 두꺼운 밴드에서 별끼리 안 뭉갬(내부 슬롯은
      //   순번 유지·경계 슬롯만 안쪽으로). 아래 슬롯별 클램프가 그 역할.
      const segPad = Math.min(perPaper * 0.9, (segBot - segTop) / 2);
      ids.forEach((id, i) => {
        const t = nodeById.get(id)?.t ?? null;
        // 이 논문의 스택 내 절대 순번 = above(위 레인들) + i(자기 레인 내). +0.5로 슬롯 중앙.
        const slot = above + i;
        const y = binTop + (slot + 0.5) * perPaper;
        // 이 별의 슬롯 대역 [slotTop, slotBot](perPaper 폭). 소분산은 이 슬롯 안에서만(순번 보존).
        //   슬롯이 세그먼트 경계에 닿으면 그쪽만 segPad로 안으로 당김(내부 슬롯은 온전한 슬롯 폭 유지).
        const slotTop = Math.max(segTop + segPad, y - perPaper / 2);
        const slotBot = Math.min(segBot - segPad, y + perPaper / 2);
        // 소분산: 자기 슬롯 내 ±25%. 슬롯 침범·순서 뒤집힘 방지(결정성 유지).
        const jitter = (hash01(id) - 0.5) * perPaper * 0.5;
        const yj = slotTop <= slotBot
          ? Math.max(slotTop, Math.min(slotBot, y + jitter))
          : (segTop + segBot) / 2; // 세그가 너무 얇아 슬롯창 소멸 시 세그 중앙(안전)
        out.set(id, { x: starX(id, t), y: yj });
      });
    }
  }
  return out;
}

/**
 * 방출 도크 목록(F-1 §6.6 ③) — 지도 밖으로 방출된(shelved) 실물 논문의 대기 목록.
 *   도크는 좌하단 "관측 공간 밖 대기 궤도": 셸브 = 이쪽으로 방출, 복원 = 여기서 지도로 재진입.
 *   스텁·개념은 논문 실물이 아니라 도크 대상 아님(쿼리가 상시 'active'를 주지만 여기서도 방어).
 *   순서: 연도 내림차순(젊은 별 먼저 — 최근에 볼 이유가 남은 순) → 동년 제목 사전순 → 무날짜 맨 뒤. 결정적.
 */
export type DockItem = { id: string; title: string; year: number | null; hue: string };
export function dockItems(
  nodes: { id: string; kind: "paper" | "concept" | "stub"; title: string; t: number | null; mapStatus: "active" | "shelved" | "pending_entry"; myAreaHue: string }[],
): DockItem[] {
  const out: DockItem[] = [];
  for (const n of nodes) {
    if (n.kind !== "paper" || n.mapStatus !== "shelved") continue;
    out.push({ id: n.id, title: n.title, year: n.t != null ? Math.floor(n.t) : null, hue: n.myAreaHue });
  }
  out.sort((a, b) => (b.year ?? -Infinity) - (a.year ?? -Infinity) || a.title.localeCompare(b.title));
  return out;
}

// 검색 매칭 필드(E-2 §4·E-3 렌즈 재사용): 노드의 어느 텍스트 필드를 질의에 태울지 단일 지점.
//   제목·별칭·조직(orgs·단일 org)·CWC 태스크·CWC Area·내 Area(myAreaName)·메서드 slug. 소문자 부분 문자열 매치.
//   E-3 §1.10: lane 철거로 노드 상위 그룹이 내 Area가 됨 → myAreaName 매치 추가(구 areaName은 CWC 참조로 유지).
export type MatchableNode = {
  id: string;
  title: string;
  alias: string;
  org?: string | null;
  orgs?: string[];
  primaryTaskSlug?: string | null;
  areaName?: string | null;
  myAreaName?: string | null;
  methodSlugs?: string[];
};

/** 질의 q에 매치되는 노드 id 집합(직접 매치만 — k-홉 없음). 빈/공백 질의는 공집합.
 *  매치 대상: 제목·별칭·org(들)·primaryTaskSlug·areaName·myAreaName·methodSlugs. 전부 소문자 contains.
 *  순수 함수 — graph3-client의 검색 선명 집합과 E-3 렌즈 검색이 공유(미래 비충돌 의무). */
export function matchNodes(nodes: MatchableNode[], q: string): Set<string> {
  const needle = q.trim().toLowerCase();
  const out = new Set<string>();
  if (!needle) return out;
  const has = (s: string | null | undefined) => s != null && s.toLowerCase().includes(needle);
  for (const n of nodes) {
    if (
      has(n.title) ||
      has(n.alias) ||
      has(n.org) ||
      has(n.primaryTaskSlug) ||
      has(n.areaName) ||
      has(n.myAreaName) ||
      (n.orgs?.some((o) => has(o)) ?? false) ||
      (n.methodSlugs?.some((m) => has(m)) ?? false)
    ) {
      out.add(n.id);
    }
  }
  return out;
}
