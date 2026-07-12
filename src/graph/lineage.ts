import { eq, or } from "drizzle-orm";
import { papers, edges, paperReferences, edgeInsights } from "@/db/schema";
import type { Db } from "@/db/client";

type EdgeLike = { srcId: string; dstId: string; type: string };

/** 방향 있는 직계 인용 이웃. 조상=나보다 과거(내가 인용), 후손=나보다 미래(나를 인용).
 * 방향은 t(월값)로 도출 — 동시점·무날짜는 방향 미상이라 제외(오표시 방지, query2.ts와 동일 원칙). */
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
    if (!other) continue;
    const ot = tOf.get(other) ?? null;
    if (ot == null || ot === selfT) continue; // 방향 미상
    if (ot < selfT) ancestors.push(other);
    else descendants.push(other);
  }
  return { ancestors, descendants };
}
