/** 그래프 3.0 순수 뷰 로직 — 나이테 배치. 캔버스 클라이언트는 결과를 그리기만 한다. */
import type { Lane } from "./lanes";

export const R_MAX = 900; // 프런티어(현재) 반지름 (그래프 좌표계)
// (구 makeTimeToRadius(등면적 sqrt 스케일)·R_MIN은 singularity.makeRadialScale로 대체되어 폐지 — 2026-07-15 잔재 청소.)

/** 문자열 해시(결정적) → [0,1). 좌표 안정성: 같은 id는 항상 같은 지터. */
function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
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
// (구 dimSet(k-홉 무방향 검색 디밍)은 singularity.matchNodes 직접 매치로 대체되어 폐지 — 2026-07-15 잔재 청소.)

// 분야 hue (다크 캔버스 전제, 색각 친화 명도 차). 각 레인에 고정 — 좌표 안정성처럼 색 안정성.
// 키는 lanes.ts의 LANES와 정확히 일치해야 한다(테스트가 LANES 순회 — 누락 시 즉시 실패).
// ── E-3 §1.10 lane 철거 이후: LANE_HUE·laneHue·AREA_HUE·areaHue는 지도 소비 0(노드가 myAreaHue를 든다).
//    my-areas.ts 시드 팔레트의 원천으로 남아 export 유지 — 값 변경 시 시드 색과 동기화 필요. ──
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
// (구 pathPointAt(호길이 비례 보간)은 D-1 인용 경로 draw-on 스윕 폐지와 함께 소비 0 — 제거(2026-07-15 잔재 청소).)

/** 눈금 3층 (§5): 5년 상시 · 연 zoom≥0.7 · 분기 zoom≥2.5 */
export function tickLevels(zoom: number): { five: boolean; yearly: boolean; quarterly: boolean } {
  return { five: true, yearly: zoom >= 0.7, quarterly: zoom >= 2.5 };
}
// (구 projectToRing(드래그 링 슬라이드 투영)은 노드 드래그 폐지(2026-07-15)로 소비 0 — 제거. 위치=정보 고정.)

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
