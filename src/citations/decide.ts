/** 인용 판정 한 벌 — 순수 함수(db만 의존, HTTP 무관). 테스트는 PGlite로 직접 찌른다.
 * 결정 2형(07-18): boolean=신원(승인/거절 — 거절은 연결 영구 억제), "load"|"nominal"=성격 티어
 * 확정(연결은 유지 — 중요도 카드의 질문은 연결 여부가 아니라 성격이다).
 *
 * 소비자 둘(2026-10-04 인박스 스펙 §7 — 사람 판정과 LLM 판정이 **한 벌**을 쓴다):
 *   · 사람 — POST /api/reconcile(src/app/api/reconcile/route.ts) → decideCitation.
 *   · LLM  — verify.citation 검증기 인입(src/verify/citation/apply.ts) → decideCitationIdentity(같은 pending 가드·같은 prev 저장)에
 *            extra = { identityLlm, decidedBy: "llm" }. 그래서 사람의 [되돌리기](POST /api/reconcile/undo)가 LLM 판정도 그대로 되돌린다.
 * (이 파일은 원래 src/app/api/reconcile/decide.ts였다 — LLM 검증기가 라우트 폴더를 import하지 않게 인용 도메인으로 옮겼다.)
 *
 * 되돌리기(2026-10-04 인박스 스펙 §2 citation 행 "되돌림(대기로) — 신설"): 판정이 덮어쓰는 값을 `signals.prev`에 남긴다
 * (jsonb 한 칸 — 마이그레이션 없음).
 *   prev = { status, tier, signals? }   status·tier = 판정 직전 컬럼 값(pending|auto · load|nominal)
 *                                       signals    = 성격 확정이 덮어쓰는 신호 키(PREV_SIGNAL_KEYS) 중 **있던 것만**(없던 키는 없음으로 복원)
 * undoCitationDecision이 prev로 복원한다(decided_at null · prev 제거). LLM이 내린 판정(decidedBy "llm")을 되돌리면
 * `identityLlm.overruled = true`를 세우고 decidedBy를 지운다 — 사람이 LLM을 뒤집은 쌍은 LLM이 다시 판정하지 않고 사람 대기로 간다
 * (src/citations/awaiting.ts CITATION_AWAITING_LLM이 overruled를 뺀다). 재구축(src/citations/build.ts)과의 맞물림:
 *   · rejected 행은 재구축이 건드리지 않는다(영구 억제 — signals째 그대로) → prev가 남는다.
 *   · approved 행은 재구축이 signals를 새로 짜되 판정 이력 키(userTier·llm*·identityLlm·decidedBy)와 함께 prev를 옮겨 싣는다 → 재구축 뒤에도 되돌릴 수 있다.
 *   · 되돌린 행은 다시 pending/auto(prev 없음)라 재구축의 일반 대상이다(신호·티어 재산정, 재발견 안 되면 스테일 정리).
 */
import { and, eq, inArray, or } from "drizzle-orm";
import { citations } from "@/db/schema";
import type { Db } from "@/db/client";
import type { ReconcileDecisionValue } from "@/app/api/reconcile/validate";

/** 성격 확정이 덮어쓰는 신호 키 — 되돌리기가 판정 전 값으로 돌린다. */
export const PREV_SIGNAL_KEYS = ["needsLlm", "userTier"] as const;

export type CitationPrev = {
  status: "pending" | "auto";
  tier: "load" | "nominal";
  signals?: Record<string, unknown>;
};

/** signals.prev 해석 — 모양이 틀리면 null(되돌릴 수 없다). */
export function parseCitationPrev(v: unknown): CitationPrev | null {
  if (!v || typeof v !== "object") return null;
  const p = v as Record<string, unknown>;
  if (p.status !== "pending" && p.status !== "auto") return null;
  if (p.tier !== "load" && p.tier !== "nominal") return null;
  const signals = p.signals && typeof p.signals === "object" ? (p.signals as Record<string, unknown>) : undefined;
  return { status: p.status, tier: p.tier, ...(signals ? { signals } : {}) };
}

/**
 * 신원 판정(승인·거절) 한 벌 — pending 가드 UPDATE + `signals.prev = { status: "pending", tier }`. `extra`는 signals에 덧붙일 키
 * (LLM 판정의 identityLlm·decidedBy — 사람 판정은 없음). 읽은 뒤 상태가 바뀌었으면(사람·재구축·다른 회차) 덮지 않고 not_pending.
 * db는 트랜잭션이어도 된다(LLM 인입이 묶음 전체를 한 트랜잭션으로 부른다).
 */
export async function decideCitationIdentity(
  db: Db,
  citingId: string,
  citedId: string,
  approve: boolean,
  extra: Record<string, unknown> = {},
): Promise<"approved" | "rejected" | "not_pending"> {
  const wherePending = and(eq(citations.citingId, citingId), eq(citations.citedId, citedId), eq(citations.status, "pending"));
  const [row] = await db.select({ signals: citations.signals, tier: citations.tier }).from(citations).where(wherePending);
  if (!row) return "not_pending";
  const prev: CitationPrev = { status: "pending", tier: row.tier };
  const [updated] = await db
    .update(citations)
    .set({
      status: approve ? "approved" : "rejected",
      decidedAt: new Date(),
      signals: { ...((row.signals ?? {}) as Record<string, unknown>), ...extra, prev },
    })
    .where(wherePending)
    .returning();
  if (!updated) return "not_pending";
  // 지도 반영은 즉시·자동(07-18 단일 원천화) — 거절의 간선 소멸도 citations 직읽기가 그대로 반영.
  return updated.status as "approved" | "rejected";
}

export async function decideCitation(
  db: Db,
  citingId: string,
  citedId: string,
  decision: ReconcileDecisionValue,
): Promise<"approved" | "rejected" | "not_pending"> {
  const pair = and(eq(citations.citingId, citingId), eq(citations.citedId, citedId));
  if (typeof decision === "string") {
    // 성격 확정: 사용자 티어가 최상 판단(§6.5 ③) — signals.userTier로 기록해 재구축(G3)이 존중.
    // 대상은 pending(구 judge 승격 행) **또는 auto 규칙 미판정 행**(2026-09-24 judge 은퇴 — 인용 중요도 카드가 auto 회색지대를
    // 보여주므로 여기서도 받는다. 신원은 certain이라 approved로 올려도 연결 사실은 그대로다).
    const whereNature = and(pair, or(eq(citations.status, "pending"), eq(citations.status, "auto")));
    const [row] = await db.select({ signals: citations.signals, status: citations.status, tier: citations.tier }).from(citations).where(whereNature);
    if (!row) return "not_pending";
    const before = (row.signals ?? {}) as Record<string, unknown>;
    const prevSignals: Record<string, unknown> = {};
    for (const k of PREV_SIGNAL_KEYS) if (before[k] !== undefined) prevSignals[k] = before[k];
    const prev: CitationPrev = { status: row.status as CitationPrev["status"], tier: row.tier, signals: prevSignals };
    const signals = { ...before, needsLlm: false, userTier: decision, prev };
    const [updated] = await db
      .update(citations)
      .set({ status: "approved", tier: decision, signals, decidedAt: new Date() })
      .where(and(pair, eq(citations.status, row.status))) // 읽은 뒤 상태가 바뀌었으면(재구축·다른 탭) 덮지 않는다
      .returning();
    if (!updated) return "not_pending";
    // 지도 반영은 즉시·자동(07-18 단일 원천화 — query2가 citations를 직접 읽는다. 캐시 재파생 불요).
    return "approved";
  }
  // 신원 — LLM 인입과 같은 함수(결과 status를 그대로 올려 라우트가 구 응답 계약({ ok, status })을 유지한다).
  return decideCitationIdentity(db, citingId, citedId, decision);
}

/**
 * 판정 되돌리기 — approved·rejected이고 signals.prev가 있는 쌍만. prev의 status·tier로 돌리고, 성격 확정이 덮어쓴 신호 키를
 * 판정 전 값으로(없던 키는 지운다), decided_at null, prev 제거. LLM 판정(decidedBy "llm")이었으면 identityLlm.overruled = true ·
 * decidedBy 제거(사람 대기로 — 머리 주석). 결과: 복원된 status 또는 not_found(판정 없음·prev 없음).
 */
export async function undoCitationDecision(db: Db, citingId: string, citedId: string): Promise<"pending" | "auto" | "not_found"> {
  const pair = and(eq(citations.citingId, citingId), eq(citations.citedId, citedId));
  const [row] = await db
    .select({ signals: citations.signals, status: citations.status })
    .from(citations)
    .where(and(pair, inArray(citations.status, ["approved", "rejected"])));
  if (!row) return "not_found";
  const sig = (row.signals ?? {}) as Record<string, unknown>;
  const prev = parseCitationPrev(sig.prev);
  if (!prev) return "not_found";
  const signals: Record<string, unknown> = { ...sig };
  delete signals.prev;
  if (row.status === "approved" && prev.signals) {
    // 성격 확정이었다(prev.signals가 있다) — 덮어쓴 키를 판정 전으로.
    for (const k of PREV_SIGNAL_KEYS) delete signals[k];
    Object.assign(signals, prev.signals);
  }
  if (sig.decidedBy === "llm") {
    // 사람이 LLM 판정을 뒤집었다 — LLM은 이 쌍을 다시 판정하지 않는다(판정 기록은 남기고 표지만 세운다).
    const llm = sig.identityLlm && typeof sig.identityLlm === "object" ? (sig.identityLlm as Record<string, unknown>) : {};
    signals.identityLlm = { ...llm, overruled: true };
    delete signals.decidedBy;
  }
  const [updated] = await db
    .update(citations)
    .set({ status: prev.status, tier: prev.tier, signals, decidedAt: null })
    .where(and(pair, eq(citations.status, row.status)))
    .returning();
  return updated ? prev.status : "not_found";
}
