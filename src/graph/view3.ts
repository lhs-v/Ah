/** 그래프 3.0 순수 뷰 로직 — 나이테 배치. 캔버스 클라이언트는 결과를 그리기만 한다. */
import type { Lane } from "./lanes";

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

export type Sector = { start: number; span: number };

/** 분야별 각도 섹터 = 논문 수 비례 배분. 반지름의 등면적(면적∝논문 수)과 같은 언어를 각도에 적용 —
 * 각 분야가 차지하는 원주가 그 분야 논문 수에 선형이라 편중(NLP·LLM 과밀)이 시각적으로 정직해진다.
 * lanes 순서대로(좌표 안정성) 누적하며 span = 2π × count/total 배분. total 0이면 균등 분할 폴백.
 * counts에 없는 lane은 count 0(=span 0). */
export function laneSectors(counts: Map<string, number>, lanes: string[]): Map<string, Sector> {
  const out = new Map<string, Sector>();
  if (lanes.length === 0) return out;
  const total = lanes.reduce((a, l) => a + (counts.get(l) ?? 0), 0);
  if (total <= 0) {
    // 폴백: 원을 lanes 수로 균등 등분(현행 등분 배치와 동형).
    const span = (2 * Math.PI) / lanes.length;
    lanes.forEach((l, i) => out.set(l, { start: i * span, span }));
    return out;
  }
  let acc = 0;
  for (const lane of lanes) {
    const span = (2 * Math.PI) * (counts.get(lane) ?? 0) / total;
    out.set(lane, { start: acc, span });
    acc += span;
  }
  return out;
}

/** 분야 섹터 중심각 + 결정적 지터. 지터는 자기 섹터 span의 ±40%(섹터 밖 이탈 없음).
 * sectors에 없는 lane은 0 반환(현행 idx<0 폴백과 동형). span 0(count 0 lane)이면 지터 0 → start 각. */
export function initialAngle(lane: string, id: string, sectors: Map<string, Sector>): number {
  const sec = sectors.get(lane);
  if (!sec) return 0;
  const center = sec.start + sec.span / 2;
  const jitter = (hash01(id) - 0.5) * sec.span * 0.8;
  return center + jitter;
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

type Link3 = { source: string; target: string; type: string; directed?: boolean };

/** 검색 디밍: 시드에서 k-홉 이내 노드 집합. 시드 없으면 null(디밍 미적용).
 * 엣지 타입 무관 무방향 탐색 — "건너 건너"의 직관 (스펙 §6, Obsidian 로컬 그래프 관행).
 * (view2에서 이관 — 레인과 무관한 범용 로직) */
export function dimSet(
  nodes: { id: string }[],
  links: Link3[],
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

// 분야 hue (다크 캔버스 전제, 색각 친화 명도 차). 각 레인에 고정 — 좌표 안정성처럼 색 안정성.
// 키는 lanes.ts의 LANES와 정확히 일치해야 한다(테스트가 LANES 순회 — 누락 시 즉시 실패).
export const LANE_HUE: Record<string, string> = {
  "NLP·LLM": "#5b8cff",
  "Vision": "#5ecb8a",
  "Generative": "#f2994a",
  "RL·Agent": "#b07cff",
  "Multimodal·Audio": "#e07aa8", // 로즈 재배정(2026-07-13) — 구 청록 #4ececb가 후손 점화색과 동일했던 충돌 해소
  "Architecture": "#8a9bb5",
  "기타": "#6b7280",
};
export function laneHue(lane: Lane | string): string {
  return LANE_HUE[lane] ?? LANE_HUE["기타"];
}

// AREA_HUE (E-2 §1.5): CWC Area명 → 색. 새 색 발명 금지 — LANE_HUE의 6색(기타 제외)을 재사용.
// CWC 실측 Area(Vision·Language·Audio·Video·General·Other)에 고정 매핑, "기타"(가상)는 회색.
// 키 미등록 Area는 팔레트 순환(areaHue가 결정적 폴백 처리) — 6색 초과분 방어.
const AREA_PALETTE = [
  LANE_HUE["NLP·LLM"],          // #5b8cff
  LANE_HUE["Vision"],           // #5ecb8a
  LANE_HUE["Generative"],       // #f2994a
  LANE_HUE["RL·Agent"],         // #b07cff
  LANE_HUE["Multimodal·Audio"], // #e07aa8
  LANE_HUE["Architecture"],     // #8a9bb5
] as const;
export const AREA_HUE: Record<string, string> = {
  Language: AREA_PALETTE[0],
  Vision: AREA_PALETTE[1],
  General: AREA_PALETTE[2],
  "RL·Agent": AREA_PALETTE[3],
  Audio: AREA_PALETTE[4],
  Video: AREA_PALETTE[5],
  Other: LANE_HUE["Architecture"],
  "기타": LANE_HUE["기타"],
};
/** Area명→hue. 등록 Area는 고정색, 미등록은 이름 해시로 팔레트 순환(결정적), "기타"는 회색. */
export function areaHue(area: string): string {
  if (area === "기타" || area === OTHER_AREA) return LANE_HUE["기타"];
  const fixed = AREA_HUE[area];
  if (fixed) return fixed;
  return AREA_PALETTE[Math.floor(hash01(area) * AREA_PALETTE.length) % AREA_PALETTE.length];
}
export const OTHER_AREA = "기타";

/** 시간 존중 라우팅(§3.1): 인용자 각도 방사 하강 → 피인용 링 원호. 불변식 min r = rt (rs ≥ rt 전제 — 시간 게이트가 보장).
 * 폴리라인 점열로 반환 — 렌더는 lineJoin round로 모서리를 부드럽게 처리한다. */
export function routeCitationPath(s: Pt, t: Pt): Pt[] {
  const rs = Math.hypot(s.x, s.y);
  const rt = Math.hypot(t.x, t.y);
  const thetaS = Math.atan2(s.y, s.x);
  const thetaT = Math.atan2(t.y, t.x);
  let dTheta = thetaT - thetaS;
  while (dTheta > Math.PI) dTheta -= 2 * Math.PI;   // 짧은 쪽 원호
  while (dTheta < -Math.PI) dTheta += 2 * Math.PI;
  const pts: Pt[] = [];
  const N_RAD = 8;
  for (let i = 0; i <= N_RAD; i++) {
    const r = rs + (rt - rs) * (i / N_RAD);
    pts.push({ x: Math.cos(thetaS) * r, y: Math.sin(thetaS) * r });
  }
  // 시작점을 정확히 소스에 고정(수치 오차 방지)
  pts[0] = { x: s.x, y: s.y };
  const arcLen = Math.abs(dTheta) * rt;
  const N_ARC = Math.min(24, Math.max(0, Math.ceil(arcLen / 20)));
  for (let i = 1; i <= N_ARC; i++) {
    const a = thetaS + dTheta * (i / N_ARC);
    pts.push({ x: Math.cos(a) * rt, y: Math.sin(a) * rt });
  }
  // 끝점을 정확히 목표에 고정(수치 오차 방지)
  pts[pts.length - 1] = { x: t.x, y: t.y };
  return pts;
}

/** 폴리라인 위 호길이 비례 t(0~1) 지점 — draw-on 스윕·대시 위상의 공통 파라미터 */
export function pathPointAt(pts: Pt[], t: number): Pt {
  if (pts.length === 0) return { x: 0, y: 0 };
  if (t <= 0) return pts[0];
  if (t >= 1) return pts[pts.length - 1];
  const seg: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    seg.push(d);
    total += d;
  }
  let want = t * total;
  for (let i = 0; i < seg.length; i++) {
    if (want <= seg[i]) {
      const k = seg[i] === 0 ? 0 : want / seg[i];
      return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * k, y: pts[i].y + (pts[i + 1].y - pts[i].y) * k };
    }
    want -= seg[i];
  }
  return pts[pts.length - 1];
}

/** 테이퍼 n분절 선폭 (인용자 w0 → 피인용 w1 선형, §3.2) */
export function taperWidths(n: number, w0: number, w1: number): number[] {
  return Array.from({ length: n }, (_, i) => w0 + (w1 - w0) * (n === 1 ? 1 : i / (n - 1)));
}

/** 눈금 3층 (§5): 5년 상시 · 연 zoom≥0.7 · 분기 zoom≥2.5 */
export function tickLevels(zoom: number): { five: boolean; yearly: boolean; quarterly: boolean } {
  return { five: true, yearly: zoom >= 0.7, quarterly: zoom >= 2.5 };
}

/** 드래그 좌표를 반지름 r 원 위로 투영(각도 보존) — 링 슬라이드(§5). 원점은 12시 폴백. */
export function projectToRing(x: number, y: number, r: number): Pt {
  const d = Math.hypot(x, y);
  if (d < 1e-9) return { x: 0, y: -r };
  return { x: (x / d) * r, y: (y / d) * r };
}

/** 방향 있는 cites만 따라 조상(target 방향)/후손(source 방향) 체인을 홉별 레벨로.
 * 애니메이션이 레벨 순으로 파동을 흘린다(§7). visited 가드로 순환 종료.
 * 동월·무날짜 cites(directed=false)는 방향 미상이라 제외.
 * 반환: string[][] — 각 원소가 해당 홉의 도달 노드 id 목록(엣지 쌍이 아님; 노드 중복 없음, 최단 홉 레벨). */
export function lineageChain(
  startId: string,
  links: Link3[],
  dir: "ancestors" | "descendants",
  maxDepth: number,
): string[][] {
  const adj = new Map<string, string[]>();
  for (const l of links) {
    if (l.type !== "cites" || !l.directed) continue;
    // cites는 source=신(후손)→target=구(조상). 조상 탐색=source→target, 후손 탐색=target→source.
    const [from, to] = dir === "ancestors" ? [l.source, l.target] : [l.target, l.source];
    if (!adj.has(from)) adj.set(from, []);
    adj.get(from)!.push(to);
  }
  const out: string[][] = [];
  const visited = new Set([startId]);
  let frontier = [startId];
  for (let d = 0; d < maxDepth && frontier.length > 0; d++) {
    const level: string[] = [];
    const next: string[] = [];
    for (const id of frontier) {
      for (const nb of adj.get(id) ?? []) {
        if (!visited.has(nb)) {
          visited.add(nb);
          level.push(nb);
          next.push(nb);
        }
      }
    }
    if (level.length > 0) out.push(level);
    frontier = next;
  }
  return out;
}

/** 흐름 대시용 링크 분류. cites 링크는 항상 source=신(인용자)→target=구(피인용)다.
 * 조상 잉크(구심·금)=구 끝이 조상, 후손 잉크(원심·청록)=신 끝이 후손. 양 끝이 같은 계보에
 * 걸린 링크만 점화(한쪽만 걸린 링크는 null — 점화 집합 밖으로 대롱대롱 방지). anc/desc는 self 미포함.
 * 방향 함정(스펙 §7): 기본 파티클은 언제나 source→target(구심)이라 후손 원심을 못 낸다 →
 * 이 분류로 캔버스에서 dash offset 부호를 갈라 구심/원심을 직접 그린다. */
export function fireLinkKind(
  source: string,
  target: string,
  anc: Set<string>,
  desc: Set<string>,
  selfId: string,
): "anc" | "desc" | null {
  if (anc.has(target) && (source === selfId || anc.has(source))) return "anc";
  if (desc.has(source) && (target === selfId || desc.has(target))) return "desc";
  return null;
}
