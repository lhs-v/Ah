/**
 * 혜성 방향(지도 UX 스펙 2026-10-23 §4.2 혜성 · §7 구현 기록 "끌어올리는 쪽") — 순수 모듈(DB·react 무의존, `"use client"` 없음).
 *
 * 별 혜성(인용 속도 상위 — topShareOf, 혜성 2묶음)은 **지금 그 별을 끌어올리는 쪽**을 향해 난다: 머리는 서재 안 최근 인용자(이 별을 인용하는
 * 논문 중 발표 연도 ≥ 올해−2)의 무게중심을 향하고, 꼬리는 그 반대로 뻗는다. 인용자가 없으면 방향이 없다(null) — 렌더는 꼬리 없이
 * 둥근 코마만 그린다(fx-scale LIGHT_COMA_*). 옛 규칙("코어 반대 = 시간이 흐르는 방향")은 계보 모드에서만 뜻이 있었고 다른 모드에서는 임의 방향이었다.
 *
 * 좌표는 호출측이 **그 모드의** 좌표를 준다(계보 극좌표·군집·개념·출처 어디든) — 전 모드에서 같은 함수다.
 * 프레임마다 링크 전부를 훑지 않도록 둘로 나눴다: 인용자 목록(recentCiters — 그래프·연도가 바뀔 때만)과 방향(headingFrom — 매 프레임 좌표로).
 * cometHeading은 둘을 이은 한 번 계산(테스트·단발 호출용).
 */

/** 혜성 판정 몫(혜성 2묶음 B) — 속도가 있는(> 0) 것 중 상위 이 비율. 별 혜성(인용 속도)·위성 꼬리(스타 속도)가 같은 규칙. */
export const COMET_TOP_SHARE = 0.2;

/** 속도 있는 후보(> 0만) 중 상위 share — 임계 = 오름차순 floor(n × (1 − share)) 번째 값, 그 이상 전부(동률 포함). id → 속도.
 *  후보가 없으면 빈 맵(혜성 없음). */
export function topShareOf(scored: readonly { id: string; score: number | null }[], share = COMET_TOP_SHARE): Map<string, number> {
  const pos = scored.filter((s): s is { id: string; score: number } => s.score != null && s.score > 0);
  const out = new Map<string, number>();
  if (pos.length === 0) return out;
  const sorted = pos.map((s) => s.score).sort((a, b) => a - b);
  const threshold = sorted[Math.min(Math.floor(sorted.length * (1 - share)), sorted.length - 1)];
  for (const s of pos) if (s.score >= threshold) out.set(s.id, s.score);
  return out;
}

/** 링크 끝 — 라이브러리(force-graph)가 문자열 id를 노드 객체로 바꿔 넣을 수 있어 둘 다 받는다. */
type End = string | { id?: string };
export type HeadingLink = { source: End; target: End; type?: string };
export type HeadingNode = { id: string; t: number | null; kind?: string; x?: number; y?: number };

/** 최근 인용자 창 — 발표 연도 ≥ 올해 − 이 값. */
export const RECENT_CITER_YEARS = 2;

const idOf = (e: End): string => (typeof e === "string" ? e : String(e.id ?? ""));

/** nodeId를 인용하는 서재 안 논문 중 최근(발표 연도 ≥ nowYear − RECENT_CITER_YEARS) 것의 id(링크 순, 중복 없음).
 *  cites 링크만(source = 인용자, target = 피인용 — query2 규약). 스텁·연도 없는 논문·nodes에 없는 논문은 서재 밖으로 본다. */
export function recentCiters(nodeId: string, links: readonly HeadingLink[], nodes: readonly HeadingNode[], nowYear: number): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const l of links) {
    if (l.type !== undefined && l.type !== "cites") continue;
    if (idOf(l.target) !== nodeId) continue;
    const src = idOf(l.source);
    if (src === nodeId || seen.has(src)) continue;
    const n = byId.get(src);
    if (!n || n.kind === "stub" || n.t == null || Math.floor(n.t) < nowYear - RECENT_CITER_YEARS) continue;
    seen.add(src);
    out.push(src);
  }
  return out;
}

/** 머리 방향(단위 벡터) — 자기 좌표에서 인용자들의 무게중심 쪽. 인용자 좌표가 없거나 무게중심이 자기 자리와 같으면 null. */
export function headingFrom(self: { x: number; y: number }, citers: readonly { x: number; y: number }[]): { x: number; y: number } | null {
  if (citers.length === 0) return null;
  let sx = 0, sy = 0;
  for (const c of citers) { sx += c.x; sy += c.y; }
  const dx = sx / citers.length - self.x, dy = sy / citers.length - self.y;
  const d = Math.hypot(dx, dy);
  if (!(d > 1e-9)) return null;
  return { x: dx / d, y: dy / d };
}

/** 인용자가 없는 혜성의 머리 방향 — 하늘 중심(원점)에서 바깥쪽 단위 벡터. 지도는 반지름이 연도라(singularity radius(year)) 바깥 = 새 연도
 *  쪽이다: "아직 서재 안에서 인용한 논문이 없는 새 논문이 앞으로 뻗어 나간다". 11-18 성장률 기준에서 가장 빠른 혜성(서재 인용자 0편)이
 *  꼬리 없는 둥근 코마로만 그려져 혜성으로 보이지 않았다(사용자 "혜성 아닌데?"). 원점이면 null. */
export function radialHeading(self: { x: number; y: number }): { x: number; y: number } | null {
  const d = Math.hypot(self.x, self.y);
  return d > 1e-9 ? { x: self.x / d, y: self.y / d } : null;
}

/** 혜성 머리 방향 한 번 계산 — nodes의 x·y(그 모드의 좌표)를 쓴다. 좌표 없는 자기·인용자는 빠진다. 방향 없음 → null. */
export function cometHeading(
  nodeId: string, links: readonly HeadingLink[], nodes: readonly HeadingNode[], nowYear: number,
): { x: number; y: number } | null {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const me = byId.get(nodeId);
  if (!me || me.x == null || me.y == null) return null;
  const pts: { x: number; y: number }[] = [];
  for (const id of recentCiters(nodeId, links, nodes, nowYear)) {
    const n = byId.get(id);
    if (n && n.x != null && n.y != null) pts.push({ x: n.x, y: n.y });
  }
  return headingFrom({ x: me.x, y: me.y }, pts);
}
