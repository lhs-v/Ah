// 특이점 지도 공간 문법(스펙 §1) — 전부 순수. 위치=정보(고정), 움직임=전이.
import { cmpStr } from "@/lib/cmp";
export const R_CORE = 90;
export const R_MAX = 900;
export const GAMMA = 1.35; // 과거 압축(>1): 오래된 연대 촘촘, 최근 넓게

export type RadialScale = {
  radius: (year: number) => number;      // horizon 미만은 R_CORE로 클램프
  isAbsorbed: (year: number) => boolean; // year < horizon
  horizon: number;
};

/**
 * 시간 축 규칙(시안 비교 2026-11-25 — `?tscale=`, 지도 UX 스펙 §14). 정식이 되면 하나만 남긴다.
 *   power 지금 — 해 비례에 GAMMA 압축(t^1.35). 서재가 최근에 몰려 있으면 최근 4년(논문 57%)이 면적 20%에 갇힌다(11-25 실측 621편).
 *   log   로그 나이 — 반지름 ∝ 1 − ln(1 + 프런티어까지 남은 해) / ln(1 + 지평선부터 프런티어까지). 최근일수록 넓고 옛 연대는 촘촘하다
 *         (지수로 느는 문헌의 나이를 로그로 펴는 재표현 — 서재 분포에 맞추지 않아 논문이 들어와도 자리가 흔들리지 않는다).
 *   even  편수 균등 — 링 면적 = 그 사이 논문 수(보이는 논문의 발표 시기 누적 비율 · 면적이라 반지름은 제곱근). 빈 띠가 없지만 링 간격이 서재를 따라 바뀐다.
 */
export const TIME_SCALES = ["power", "log", "even"] as const;
export type TimeScale = (typeof TIME_SCALES)[number];

/** `?tscale=` 값 → 시간 축 규칙. log·even 밖(없음·오타)은 지금 규칙(power). */
export function timeScaleOf(v: string | null | undefined): TimeScale {
  return v === "log" || v === "even" ? v : "power";
}

/** 편수 균등의 누적 비율 F(y) — 지평선 h에서 0, 프런티어 top에서 1, 그 사이는 논문 발표 시기(중간 순위)를 잇는 꺾은선. 논문이 없으면 해 비례. */
function evenShare(h: number, top: number, years: readonly number[]): (y: number) => number {
  const vis = years.filter((y) => y >= h && y < top).sort((a, b) => a - b);
  if (vis.length === 0) return (y) => (y - h) / (top - h);
  const knots: { x: number; f: number }[] = [{ x: h, f: 0 }];
  for (let i = 0; i < vis.length;) {
    let j = i;
    while (j < vis.length && vis[j] === vis[i]) j++;
    const f = (i + (j - i) / 2) / vis.length; // 같은 시기 묶음은 중간 순위
    const last = knots[knots.length - 1];
    if (vis[i] <= last.x) last.f = Math.max(last.f, f);
    else knots.push({ x: vis[i], f });
    i = j;
  }
  knots.push({ x: top, f: 1 });
  return (y) => {
    if (y <= h) return 0;
    if (y >= top) return 1;
    let k = 1;
    while (knots[k].x < y) k++;
    const a = knots[k - 1], b = knots[k];
    return a.f + (b.f - a.f) * ((y - a.x) / (b.x - a.x));
  };
}

export function makeRadialScale(o: { minYear: number; maxYear: number; horizon: number; mode?: TimeScale; years?: readonly number[] }): RadialScale {
  const h = Math.min(Math.max(o.horizon, o.minYear), o.maxYear - 1);
  const top = o.maxYear + 1; // 프런티어 동형(기존 교훈)
  const span = top - h;
  const clamp01 = (v: number) => Math.min(Math.max(v, 0), 1);
  if (o.mode === "log") {
    const full = Math.log(1 + span);
    return {
      horizon: h,
      isAbsorbed: (y) => y < h,
      radius: (y) => R_CORE + (R_MAX - R_CORE) * clamp01(1 - Math.log(1 + Math.max(top - y, 0)) / full),
    };
  }
  if (o.mode === "even") {
    const share = evenShare(h, top, o.years ?? []);
    return {
      horizon: h,
      isAbsorbed: (y) => y < h,
      radius: (y) => Math.sqrt(R_CORE ** 2 + (R_MAX ** 2 - R_CORE ** 2) * clamp01(share(y))),
    };
  }
  return {
    horizon: h,
    isAbsorbed: (y) => y < h,
    radius: (y) => {
      const t = clamp01((y - h) / span);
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

/** Area 전수 순열 seriation(6개=720) — 인접 Area 간 flow 합 최대. 8개 이상이면 greedy 최근접 이웃으로 전환(시작=총 flow 최대
 * Area, 매 단계 현재 끝과 flow 최대 미방문 append).
 * closed = 원이 닫혀 있다(마지막과 첫째가 실제로 이웃): 첫 원소 고정으로 회전 동치를 지우고 감아 도는 쌍까지 센다.
 * closed = false = 원 한 곳이 끊겨 있다 — 잔여 칸이 마지막 앵커와 첫 앵커 사이에 끼어(지금 421편 중 185편, 원의 절반 가까이) 둘은
 * 화면에서 이웃이 아니다. 그때 감아 도는 쌍을 이웃으로 세면 계산은 붙였다고 믿는데 화면에선 멀리 떨어진다(11-18 사용자 "Agent Memory와
 * Agents가 붙어 있고 Memory Lifecycle이 혼자 멀리" — Memory Lifecycle–Agent Memory 32가 잔여 칸 건너편 이웃으로 세졌다). 그래서
 * 열린 줄로 세고 전체 순열을 본다(첫 원소 고정은 줄에서는 최적을 빠뜨린다). */
export function seriateAreas(areaNames: string[], flows: Map<string, number>, closed = true): string[] {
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
  const pairs = closed ? areaNames.length : areaNames.length - 1; // 열린 줄은 감아 도는 쌍을 세지 않는다
  const perm = (arr: string[], acc: string[]) => {
    if (!arr.length) {
      const order = closed ? [first, ...acc] : acc;
      let s = 0;
      for (let i = 0; i < pairs; i++) s += flowBetween(order[i], order[(i + 1) % order.length]);
      if (s > bestScore) { bestScore = s; best = order; }
      return;
    }
    for (let i = 0; i < arr.length; i++) perm([...arr.slice(0, i), ...arr.slice(i + 1)], [...acc, arr[i]]);
  };
  perm(closed ? rest : [...areaNames], []);
  return best;
}

/** 계보 소섹터 키(앵커 묶음 §3) — 상위 그룹이 논문별 앵커가 되면서 한 태스크의 논문이 여러 앵커에 흩어진다(구 태스크→Area
 *  1:1 표는 은퇴). 소섹터를 (그룹 키, 태스크 slug) 쌍으로 세워 "섹터 = 앵커"를 지킨다. 구분자는 id·slug에 나오지 않는 제어
 *  문자, 라벨은 sectorTaskSlug로 태스크 slug만 되읽는다. (SectorSpan.areaName 칸에는 그룹 키가 든다 — 이름은 호출자가 붙인다.) */
const SECTOR_SEP = "\u0001";
/** 주 태스크가 없는 논문의 가상 태스크(계보 칸 안의 작은 칸 · `?task=` 딥링크 값 — 앵커 관리의 잔여 구성 "주 태스크 없음" 줄이 이 값으로 지도를 연다). */
export const MISC_TASK = "_misc";
export const sectorTaskKey = (group: string, taskSlug: string): string => `${group}${SECTOR_SEP}${taskSlug}`;
export const sectorTaskSlug = (key: string): string => key.slice(key.indexOf(SECTOR_SEP) + 1);
export type SectorSpan = { start: number; span: number; areaName: string };
const GAP = (2 * Math.PI) / 180;
const MIN_SPAN = (4 * Math.PI) / 180;
/** 모든 태스크의 바닥 폭 합이 가용 각도에서 차지할 수 있는 최대 몫 — 나머지 각도는 언제나 편수 비례다. */
export const SECTOR_FLOOR_SHARE = 0.25;
/** 칸 안 별 각도에서 순위 간격이 차지하는 비중 — 나머지는 인용 끌림 각도(assignAngles). */
export const SECTOR_RANK_MIX = 0.7;

/** Area 순서에 따라 Task 소섹터 배치 — 폭 = 바닥 + 편수 비례 나머지, Area 사이 갭 2°. 바닥은 4°이되 전체 바닥 합이 가용 각도의
 *  SECTOR_FLOOR_SHARE를 넘지 않게 낮춘다. 왜(2026-11-07 겹침 진단): 옛 규칙은 태스크 수 × 4°가 가용 각도를 넘자(98개) 최소 폭이
 *  평균이 되어 모든 칸이 3.55°로 같아졌다 — 27편 칸과 1편 칸의 폭이 같아 별이 한 칸에 몰렸다. */
export function buildSectors(
  areaOrder: string[],
  tasks: Map<string, { areaName: string; count: number }>,
): { areas: Map<string, SectorSpan>; tasks: Map<string, SectorSpan> } {
  const byArea = new Map<string, { slug: string; count: number }[]>();
  for (const a of areaOrder) byArea.set(a, []);
  for (const [slug, t] of tasks) byArea.get(t.areaName)?.push({ slug, count: t.count });
  for (const list of byArea.values()) list.sort((a, b) => b.count - a.count || cmpStr(a.slug, b.slug));
  const totalCount = Math.max(1, [...tasks.values()].reduce((s, t) => s + t.count, 0));
  const avail = Math.PI * 2 - GAP * areaOrder.length;
  const taskCount = tasks.size;
  const floor = Math.min(MIN_SPAN, (avail * SECTOR_FLOOR_SHARE) / Math.max(1, taskCount));
  const rest = avail - floor * taskCount;
  const spanOf = (count: number) => floor + rest * (count / totalCount);
  const areas = new Map<string, SectorSpan>();
  const taskSectors = new Map<string, SectorSpan>();
  let cursor = -Math.PI / 2; // 12시 시작(기존 자오선 문법)
  for (const a of areaOrder) {
    const list = byArea.get(a)!;
    const areaStart = cursor;
    for (const { slug, count } of list) {
      const span = spanOf(count);
      taskSectors.set(slug, { start: cursor, span, areaName: a });
      cursor += span;
    }
    areas.set(a, { start: areaStart, span: cursor - areaStart, areaName: a });
    cursor += GAP;
  }
  return { areas, tasks: taskSectors };
}

/** 각도를 [−π, π)로 접는다. */
export function wrapPi(a: number): number {
  const tau = Math.PI * 2;
  return (((a + Math.PI) % tau) + tau) % tau - Math.PI;
}

/** 칸 안 각도 — 초기값은 칸 안 균등(제목순), 바리센트릭 3회로 부모(grade 가중) 평균각 쪽으로 끌고, 끌린 결과는 **칸 안의 순서**로 쓴다:
 *  순위 간격 SECTOR_RANK_MIX + 끌린 각도 나머지. Sugiyama 계층 배치가 바리센터를 순서에만 쓰는 것과 같은 이유다 — 좌표에 바로 쓰면
 *  같은 논문을 인용한 별들이 간격 1/8로 수축해 한 점에 쌓인다(2026-11-07 진단: Agents 2026 무더기 23편). */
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
    list.sort((a, b) => cmpStr(a.title, b.title));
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
      // 칸 중심 기준으로 펼친 뒤 클램프 — atan2는 (−π, π]인데 칸은 −π/2 ~ 3π/2라, π를 넘는 칸에서 그대로 클램프하면 부모가 같은 칸에 있어도
      // 전부 칸 시작으로 쏠린다(2026-11-07 진단).
      const mid = sec.start + sec.span / 2;
      const near = mid + wrapPi(target - mid);
      const clamped = Math.min(Math.max(near, sec.start), sec.start + sec.span);
      angles.set(n.id, (angles.get(n.id)! + clamped) / 2); // 절반 이동 — 진동 방지
    }
  }
  for (const [slug, list] of byTask) {
    const sec = taskSectors.get(slug);
    if (!sec) continue;
    const ordered = [...list].sort((a, b) => angles.get(a.id)! - angles.get(b.id)! || cmpStr(a.id, b.id));
    ordered.forEach((n, i) => {
      const even = sec.start + ((i + 0.5) / ordered.length) * sec.span;
      angles.set(n.id, SECTOR_RANK_MIX * even + (1 - SECTOR_RANK_MIX) * angles.get(n.id)!);
    });
  }
  return angles;
}

/** 비점화 간선의 줌 단계 — L1 = 간선 없음, L2 = 개별 나선. (구 L0 Area 번들은 R27에서 걷었다.) */
export type EdgeLod = "L1" | "L2";
export function edgeLod(zoom: number, firing: boolean): EdgeLod {
  if (firing) return "L2";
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

// ═══════════════════════════════════════════════════════════════════════════
// 배치(지도 보기 구조 2026-11-18 — 사용자 결정 S1: 계보 · 출처 둘). geneology(기본)는 buildSectors/assignAngles가, 출처는 venue-sky.ts의 venueSky가
// (출처 은하수 — 시간 자 · 물줄기 · 성간 가스 · 빛줄기, 2026-11-18 2단계) 고정 좌표를 낸다. 전환은 클라가 lerp. (구 군집 배치 clusterLayout — 임베딩 PCA·
// 앵커 극점 — 와 개념 배치 conceptLayout — 빈도 상위 12 개념 허브 — 는 그 결정으로 걷었다. 행위자 배치 actorLayout은 엔티티 지도가 대체하며 2026-09-25 은퇴.
// 옛 출처 배치 venueLayout(직선 시간 × 연 bin · 미게재 맨 아래 레인)과 곡선 venueStreamEdgeYAt은 venue-sky.ts로 옮겨 다시 짰다.)
// ═══════════════════════════════════════════════════════════════════════════

// (구 ghostAngle(유령 소환 각도, F-1 §6.6 ②)은 07-16 사용자 결정(유령 기능 제거)으로 삭제.)

/**
 * 방출 도크 목록(F-1 §6.6 ③) — 지도 밖으로 방출된(shelved) 실물 논문의 대기 목록.
 *   도크는 좌하단 "관측 공간 밖 대기 궤도": 셸브 = 이쪽으로 방출, 복원 = 여기서 지도로 재진입.
 *   스텁은 논문 실물이 아니라 도크 대상 아님(쿼리가 상시 'active'를 주지만 여기서도 방어).
 *   순서: 연도 내림차순(젊은 별 먼저 — 최근에 볼 이유가 남은 순) → 동년 제목 사전순 → 무날짜 맨 뒤. 결정적.
 */
export type DockItem = { id: string; title: string; year: number | null; hue: string };
export function dockItems(
  nodes: { id: string; kind: "paper" | "stub"; title: string; t: number | null; mapStatus: "active" | "shelved" | "pending_entry"; anchorHue: string }[],
): DockItem[] {
  const out: DockItem[] = [];
  for (const n of nodes) {
    if (n.kind !== "paper" || n.mapStatus !== "shelved") continue;
    out.push({ id: n.id, title: n.title, year: n.t != null ? Math.floor(n.t) : null, hue: n.anchorHue });
  }
  out.sort((a, b) => (b.year ?? -Infinity) - (a.year ?? -Infinity) || cmpStr(a.title, b.title));
  return out;
}

// 검색 매칭 필드(E-2 §4·E-3 렌즈 재사용): 노드의 어느 텍스트 필드를 질의에 태울지 단일 지점.
//   제목·별칭·조직(orgs·단일 org)·CWC 태스크·CWC Area·앵커 이름(anchorName)·메서드 slug. 소문자 부분 문자열 매치.
//   앵커 묶음: 노드 상위 그룹 = 1순위 앵커 → anchorName 매치(구 areaName은 CWC 참조로 유지).
export type MatchableNode = {
  id: string;
  title: string;
  alias: string;
  org?: string | null;
  orgs?: string[];
  primaryTaskSlug?: string | null;
  areaName?: string | null;
  anchorName?: string | null;
  methodSlugs?: string[];
};

/** 질의 q에 매치되는 노드 id 집합(직접 매치만 — k-홉 없음). 빈/공백 질의는 공집합.
 *  매치 대상: 제목·별칭·org(들)·primaryTaskSlug·areaName·anchorName·methodSlugs. 전부 소문자 contains.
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
      has(n.anchorName) ||
      (n.orgs?.some((o) => has(o)) ?? false) ||
      (n.methodSlugs?.some((m) => has(m)) ?? false)
    ) {
      out.add(n.id);
    }
  }
  return out;
}
