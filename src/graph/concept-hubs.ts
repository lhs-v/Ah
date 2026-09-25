/**
 * 개념 모드 허브 집계(§1.6 배치 + 개념 층 §2.3 배지) — 클라 안전 순수 모듈(react·db 미의존).
 * 규칙은 구 graph3-client의 conceptTop12 useMemo 그대로다(모집단·정렬·상한 무변). 달라진 것은
 * **paperCount를 버리지 않고 함께 내린다**는 점뿐 — 1편 개념 허브를 흐리게 그리는 술어가 그것이다.
 */
import { cmpStr } from "@/lib/cmp";

export type ConceptHub = { slug: string; paperCount: number };
/** 허브 상한 — 구 top12의 12. 배치(conceptLayout)가 등간격 원에 세우는 수다. */
export const CONCEPT_HUB_MAX = 12;

export function conceptHubsFromNodes(
  nodes: readonly { kind: string; mapStatus: string; methodSlugs: string[] }[],
): ConceptHub[] {
  const counts = new Map<string, number>();
  for (const n of nodes) {
    if (n.kind !== "paper" || n.mapStatus !== "active") continue; // §6.6 ① — 허브 선정도 보이는 것 기준
    for (const m of n.methodSlugs) counts.set(m, (counts.get(m) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || cmpStr(a[0], b[0]))
    .slice(0, CONCEPT_HUB_MAX)
    .map(([slug, paperCount]) => ({ slug, paperCount }));
}
