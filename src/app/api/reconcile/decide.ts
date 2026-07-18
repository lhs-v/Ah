/** reconcile POST 핵심 — 순수 함수(db만 의존, HTTP 무관). 테스트는 PGlite로 직접 찌른다.
 * 결정 2형(07-18): boolean=신원(승인/거절 — 거절은 연결 영구 억제), "load"|"nominal"=성격 티어
 * 확정(연결은 유지 — B 섹션의 질문은 연결 여부가 아니라 성격이다). */
import { and, eq } from "drizzle-orm";
import { citations } from "@/db/schema";
import { rebuildEdgesForPaper } from "@/graph/edges";
import type { Db } from "@/db/client";
import type { ReconcileDecisionValue } from "./validate";

export async function decideCitation(
  db: Db,
  citingId: string,
  citedId: string,
  decision: ReconcileDecisionValue,
): Promise<"approved" | "rejected" | "not_pending"> {
  const wherePending = and(
    eq(citations.citingId, citingId),
    eq(citations.citedId, citedId),
    eq(citations.status, "pending"),
  );
  if (typeof decision === "string") {
    // 성격 확정: 사용자 티어가 최상 판단(§6.5 ③) — signals.userTier로 기록해 재구축(G3)이 존중.
    const [row] = await db.select({ signals: citations.signals }).from(citations).where(wherePending);
    if (!row) return "not_pending";
    const signals = { ...((row.signals ?? {}) as Record<string, unknown>), needsLlm: false, userTier: decision };
    const [updated] = await db
      .update(citations)
      .set({ status: "approved", tier: decision, signals, decidedAt: new Date() })
      .where(wherePending)
      .returning();
    if (!updated) return "not_pending";
    await rebuildEdgesForPaper(db, citingId); // 티어 변화 즉시 지도 반영(잉크는 load만)
    return "approved";
  }
  const [updated] = await db
    .update(citations)
    .set({ status: decision ? "approved" : "rejected", decidedAt: new Date() })
    .where(wherePending)
    .returning();
  if (!updated) return "not_pending";
  await rebuildEdgesForPaper(db, citingId); // 승인 즉시 지도 반영 (거절도 엣지 제거 반영)
  // 결과 status를 그대로 올려 라우트가 구 응답 계약({ ok, status })을 유지한다(리뷰 Important).
  return updated.status as "approved" | "rejected";
}
