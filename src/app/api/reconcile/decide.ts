/** reconcile POST 핵심 — 순수 함수(db만 의존, HTTP 무관). 테스트는 PGlite로 직접 찌른다.
 * 결정 2형(07-18): boolean=신원(승인/거절 — 거절은 연결 영구 억제), "load"|"nominal"=성격 티어
 * 확정(연결은 유지 — B 섹션의 질문은 연결 여부가 아니라 성격이다). */
import { and, eq, or } from "drizzle-orm";
import { citations } from "@/db/schema";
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
    // 대상은 pending(구 judge 승격 행) **또는 auto 규칙 미판정 행**(2026-09-24 judge 은퇴 — 인용 중요도 덱이 auto 회색지대를
    // 보여주므로 여기서도 받는다. 신원은 certain이라 approved로 올려도 연결 사실은 그대로다).
    const whereNature = and(
      eq(citations.citingId, citingId),
      eq(citations.citedId, citedId),
      or(eq(citations.status, "pending"), eq(citations.status, "auto")),
    );
    const [row] = await db.select({ signals: citations.signals }).from(citations).where(whereNature);
    if (!row) return "not_pending";
    const signals = { ...((row.signals ?? {}) as Record<string, unknown>), needsLlm: false, userTier: decision };
    const [updated] = await db
      .update(citations)
      .set({ status: "approved", tier: decision, signals, decidedAt: new Date() })
      .where(whereNature)
      .returning();
    if (!updated) return "not_pending";
    // 지도 반영은 즉시·자동(07-18 단일 원천화 — query2가 citations를 직접 읽는다. 캐시 재파생 불요).
    return "approved";
  }
  const [updated] = await db
    .update(citations)
    .set({ status: decision ? "approved" : "rejected", decidedAt: new Date() })
    .where(wherePending)
    .returning();
  if (!updated) return "not_pending";
  // 지도 반영은 즉시·자동(07-18 단일 원천화) — 거절의 간선 소멸도 citations 직읽기가 그대로 반영.
  // 결과 status를 그대로 올려 라우트가 구 응답 계약({ ok, status })을 유지한다(리뷰 Important).
  return updated.status as "approved" | "rejected";
}
