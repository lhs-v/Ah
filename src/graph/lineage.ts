import { eq, or } from "drizzle-orm";
import { papers, edges, paperReferences, edgeInsights } from "@/db/schema";
import type { Db } from "@/db/client";

type EdgeLike = { srcId: string; dstId: string; type: string };

/** 방향 있는 직계 인용 이웃. 조상=나보다 과거(내가 인용), 후손=나보다 미래(나를 인용).
 * 방향은 t(월값)로 도출 — 동시점·무날짜는 방향 미상이라 제외(오표시 방지, query2.ts와 동일 원칙).
 * 입력 계약: edgeRows는 selfId 셀프 루프를 포함하지 않는다고 가정하며(위 가드로 방어),
 * 같은 쌍이 중복 등장하면 결과에도 중복될 수 있다(호출자는 DB PK로 유니크한 edges를 넘긴다). */
export function directCitationNeighbors(
  selfId: string,
  edgeRows: EdgeLike[],
  tOf: Map<string, number | null>,
): { ancestors: string[]; descendants: string[] } {
  const selfT = tOf.get(selfId) ?? null;
  const ancestors: string[] = [];
  const descendants: string[] = [];
  if (selfT == null) return { ancestors, descendants };
  for (const e of edgeRows) {
    if (e.type !== "citation") continue;
    const other = e.srcId === selfId ? e.dstId : e.dstId === selfId ? e.srcId : null;
    if (!other || other === selfId) continue; // 셀프 루프 방어(엣지 정규화상 발생하지 않지만 계약 명시)
    const ot = tOf.get(other) ?? null;
    if (ot == null || ot === selfT) continue; // 방향 미상
    if (ot < selfT) ancestors.push(other);
    else descendants.push(other);
  }
  return { ancestors, descendants };
}
