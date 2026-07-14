// 특이점 지도 공간 문법(스펙 §1) — 전부 순수. 위치=정보(고정), 움직임=전이.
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
      let wsum = 0, asum = 0;
      for (const p of ps) {
        const pa = angles.get(p.id);
        if (pa == null) continue;
        const w = Math.max(1, p.grade);
        wsum += w; asum += pa * w;
      }
      if (!wsum) continue;
      const target = asum / wsum;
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
