/** 그래프 3.0 순수 뷰 로직 — 나이테 배치. 캔버스 클라이언트는 결과를 그리기만 한다. */
import type { Lane } from "./lanes";

// (구 R_MAX·makeTimeToRadius·R_MIN은 singularity.makeRadialScale로 대체되어 폐지 — 소비처 전량
//  singularity에서 import(2026-07-15·07-19 잔재 청소). view3의 R_MAX·hash01은 소비 0이라 제거.)

// (구 cohortSet·COHORT_HALF_YEAR(동시대 ±2분기 집합)은 점화 동시대 면제 제거(사용자 07-15)로 소비 0 — 제거.
//  코호트 개념은 "연도 링 펼치기 뷰"가 다시 논의되면 재등장할 수 있다(구 ROADMAP.md 백로그 — 2026-09-24 삭제, git 이력).)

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

type Link3 = { source: string; target: string; type: string; directed?: boolean; tier?: "load" | "nominal" };
// (구 dimSet(k-홉 무방향 검색 디밍)은 singularity.matchNodes 직접 매치로 대체되어 폐지 — 2026-07-15 잔재 청소.)

// 분야 hue (다크 캔버스 전제, 색각 친화 명도 차). 각 레인에 고정 — 좌표 안정성처럼 색 안정성.
// 키는 lanes.ts의 LANES와 정확히 일치해야 한다(테스트가 LANES 순회 — 누락 시 즉시 실패).
// ── E-3 §1.10 lane 철거 이후: LANE_HUE·laneHue·AREA_HUE·areaHue는 지도 소비 0(노드가 myAreaHue를 든다).
//    팔레트 **소유자는 my-areas.ts**(HUE·MISC_AREA — 역사적으로 이 표에서 색을 가져갔지만 이제
//    저쪽이 정본): 여기는 클라 번들 계열(graph3-client가 import)이라 DB 계층(my-areas)을 물지 않는
//    규율상 값 사본으로 남는다 — "기타" #6b7280 포함, 값 변경 시 my-areas와 동기(의도 사본). ──
export const LANE_HUE: Record<string, string> = {
  "NLP·LLM": "#6f9dff", // G-2b: 구 #5b8cff가 --link와 동일했던 충돌 해소(C5) — 한 단계 밝은 블루로 이동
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

// (구 AREA_HUE·AREA_PALETTE·areaHue·OTHER_AREA(E-2 §1.5 위치 팔레트)는 07-19 잔재 청소로 제거 —
//  노드가 myAreaHue를 직접 들고 오고 graph3-client는 areaHueByName으로 조회한다. 지도 소비 0.
//  §1.10 lane 철거 후 위치 기반 색은 my-areas 시드 색(LANE_HUE)으로 완전 대체됨.)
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
 * 조상 잉크(구심·금)=구 끝이 조상, 후손 잉크(원심·청록)=신 끝이 후손.
 *
 * 세대 경계 판정(사용자 07-15 실관찰): 계보 사슬의 인접 간선만 점화한다 — 두 끝의 BFS 최단거리
 * 깊이가 정확히 +1 차이일 때만 anc/desc. self는 깊이 0으로 취급.
 *   anc:  dTgt = ancDepth.get(target)(≥1 필수), dSrc = source===self ? 0 : ancDepth.get(source),
 *         dTgt === dSrc + 1일 때만 "anc".
 *   desc: dSrc = descDepth.get(source)(≥1 필수), dTgt = target===self ? 0 : descDepth.get(target),
 *         dSrc === dTgt + 1일 때만 "desc".
 * 구 규칙("target∈anc && source∈anc")은 같은 세대 형제끼리의 인용(후손 T5→후손 RoBERTa,
 * 조상 LayerNorm→조상 Adam)까지 anc/desc로 과포함해 금/청 나선을 오채색했다. +1 경계로 형제(깊이
 * 차 0)·교차(차 ≥2)를 배제한다. BFS 최단거리 성질상 직통 사슬 간선의 상대는 항상 깊이 1 차이라
 * 사슬 간선은 전부 잡힌다. 한쪽만 걸린 간선은 depth 미정(undefined)이라 자동으로 null(대롱대롱 방지).
 *
 * 방향 함정(스펙 §7): 기본 파티클은 언제나 source→target(구심)이라 후손 원심을 못 낸다 →
 * 이 분류로 캔버스에서 dash offset 부호를 갈라 구심/원심을 직접 그린다. */
export function fireLinkKind(
  source: string,
  target: string,
  ancDepth: Map<string, number>,
  descDepth: Map<string, number>,
  selfId: string,
): "anc" | "desc" | null {
  const dTgtAnc = ancDepth.get(target);
  if (dTgtAnc != null && dTgtAnc >= 1) {
    const dSrc = source === selfId ? 0 : ancDepth.get(source);
    if (dSrc != null && dTgtAnc === dSrc + 1) return "anc";
  }
  const dSrcDesc = descDepth.get(source);
  if (dSrcDesc != null && dSrcDesc >= 1) {
    const dTgt = target === selfId ? 0 : descDepth.get(target);
    if (dTgt != null && dSrcDesc === dTgt + 1) return "desc";
  }
  return null;
}

/** 점화 사슬이 타는 간선 집합의 단일 출처. 현재는 load cites 뿐.
 * 미래에 저자/기관 관계가 링크로 물리화되면 여기 필터를 넓힌다 — 단 그때는 lineageChain 내부도
 * 여전히 cites/directed를 필터하므로(view3.ts lineageChain) 그 분기도 함께 일반화해야 한다.
 * 지금은 만들지 않는다(YAGNI). 이 함수는 "필터의 이름"을 뽑아 이중화를 막을 뿐. */
export function fireEdges(links: Link3[]): Link3[] {
  return links.filter((l) => l.type === "cites" && l.tier === "load");
}
