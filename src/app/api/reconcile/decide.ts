/** reconcile POST 핵심 — 순수 함수(db만 의존, HTTP 무관). 테스트는 PGlite로 직접 찌른다. */
import { and, eq } from "drizzle-orm";
import { citations } from "@/db/schema";
import { rebuildEdgesForPaper } from "@/graph/edges";
import type { Db } from "@/db/client";

export async function decideCitation(
  db: Db,
  citingId: string,
  citedId: string,
  approve: boolean,
): Promise<"decided" | "not_pending"> {
  const [updated] = await db
    .update(citations)
    .set({ status: approve ? "approved" : "rejected", decidedAt: new Date() })
    .where(
      and(
        eq(citations.citingId, citingId),
        eq(citations.citedId, citedId),
        eq(citations.status, "pending"),
      ),
    )
    .returning();
  if (!updated) return "not_pending";
  await rebuildEdgesForPaper(db, citingId); // 승인 즉시 지도 반영 (거절도 엣지 제거 반영)
  return "decided";
}
