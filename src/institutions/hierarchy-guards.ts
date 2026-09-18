/**
 * parent·merged_into 가드(기관 스펙 §3.1 "깊이 ≤ 2·순환 금지는 apply·API 가드가 강제" · §5.5 "미지 slug면 null로
 * 강등하고 reason에 기록"). 순수 — 노드 맵(id → parent/merged)은 호출자가 한 번 읽어 넘긴다. 승격 apply(actor llm —
 * 강등 + demotionLabel을 원장 reason에)와 T5 aliases PATCH(actor user — demoted.length > 0이면 **409** DEPTH_EXCEEDED_ERROR,
 * 문구는 T5 소유)가 **같은 술어**를 쓴다(저자 identity-guards.ts 관례: K 안 2벌 금지). 그래서 `verify/` 아래가 아니라
 * `src/institutions/`에 산다(D2 — API가 검증기 디렉터리를 import하지 않는다).
 * 규칙: parent는 존재(unknown)·자기 아님·순환 없음(cycle)·`chainDepth(parent)+1 ≤ INSTITUTION_MAX_DEPTH`·자기에게 하위가 있으면
 * 불가(하위 체인이 3이 된다 — depth). mergedInto는 존재(unknown)·자기 아님(cycle)·**흡수처가 흡수되지 않음**(체인 금지 — 재구축·궤적이
 * 1단만 접는다 — depth). demoted는 구조체 3어휘(D2) — 사람 문구는 demotionLabel 한 벌.
 */
import { INSTITUTION_MAX_DEPTH } from "@/db/schema";

export type HierarchyNode = { parentId: string | null; mergedIntoId: string | null };
export type HierarchyInput = { parentId: string | null; mergedIntoId: string | null };
export type HierarchyDemotion = { field: "parent" | "mergedInto"; reason: "unknown" | "depth" | "cycle" };
export type HierarchyResult = HierarchyInput & { demoted: HierarchyDemotion[] };

export function chainDepth(nodes: ReadonlyMap<string, HierarchyNode>, id: string): number {
  const seen = new Set<string>();
  let cur: string | null = id;
  let depth = 0;
  while (cur != null) {
    if (seen.has(cur)) return Infinity;
    seen.add(cur);
    depth++;
    cur = nodes.get(cur)?.parentId ?? null;
  }
  return depth;
}

function ancestors(nodes: ReadonlyMap<string, HierarchyNode>, id: string): Set<string> {
  const out = new Set<string>();
  let cur: string | null = nodes.get(id)?.parentId ?? null;
  while (cur != null && !out.has(cur)) { out.add(cur); cur = nodes.get(cur)?.parentId ?? null; }
  return out;
}

export function resolveHierarchy(
  nodes: ReadonlyMap<string, HierarchyNode>, selfId: string | null, input: HierarchyInput,
): HierarchyResult {
  const demoted: HierarchyDemotion[] = [];
  let { parentId, mergedIntoId } = input;
  const drop = (field: HierarchyDemotion["field"], reason: HierarchyDemotion["reason"]) => { demoted.push({ field, reason }); };
  if (parentId != null) {
    if (!nodes.has(parentId)) { drop("parent", "unknown"); parentId = null; }
    else if (parentId === selfId) { drop("parent", "cycle"); parentId = null; }                                   // 자기 자신 = 길이 1 순환
    else if (selfId != null && ancestors(nodes, parentId).has(selfId)) { drop("parent", "cycle"); parentId = null; }
    else if (chainDepth(nodes, parentId) + 1 > INSTITUTION_MAX_DEPTH) { drop("parent", "depth"); parentId = null; }
    else if (selfId != null && [...nodes.values()].some((n) => n.parentId === selfId)) { drop("parent", "depth"); parentId = null; } // 하위 조직 보유 — 하위 체인이 3
  }
  if (mergedIntoId != null) {
    const m = nodes.get(mergedIntoId);
    if (!m) { drop("mergedInto", "unknown"); mergedIntoId = null; }
    else if (mergedIntoId === selfId) { drop("mergedInto", "cycle"); mergedIntoId = null; }
    else if (m.mergedIntoId != null) { drop("mergedInto", "depth"); mergedIntoId = null; }                        // 흡수 체인 = 접힘 깊이 2
  }
  return { parentId, mergedIntoId, demoted };
}

/** 사람 문구 1벌 — names에는 호출자가 아는 이름(apply는 LLM이 준 slug, T5는 요청 slug)을 넘긴다(id를 찍지 않는다). */
export function demotionLabel(d: HierarchyDemotion, names: HierarchyInput): string {
  const who = (d.field === "parent" ? names.parentId : names.mergedIntoId) ?? "?";
  if (d.reason === "unknown") return `${d.field} 미지 slug 강등: ${who}`;
  if (d.reason === "cycle") return `${d.field} 순환(${who})`;
  return d.field === "parent" ? `parent 깊이 초과(${who})` : `mergedInto 체인(${who}은 이미 흡수됨)`;
}
