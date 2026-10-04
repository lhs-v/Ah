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
import { and, eq, gte, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import { citations } from "@/db/schema";
import type { Db } from "@/db/client";
import { citationVerifiedCardKey, localDayKey } from "@/spotlight/kinds";
import { expireByKeys } from "@/spotlight/store";
import { CITATION_LLM_DECIDED } from "./awaiting";

/** 판정 값 — boolean = 신원(승인/거절), 문자열 = 성격 티어(07-18 결정 2형). 바디 검증(src/app/api/reconcile/validate.ts)이 이 타입을
 *  가져다 쓴다(도메인 → 라우트 방향 — 리뷰 11). */
export type ReconcileDecisionValue = boolean | "load" | "nominal";

/**
 * signals 갱신은 **바꾸는 키만** jsonb로 병합한다(리뷰 8): 읽은 signals를 통째로 다시 쓰면 읽기와 쓰기 사이에 재구축이 쓴 신호(멘션 수·
 * 대조 재료·identityLlm)를 옛 값으로 덮는다. `drop` 키를 빼고 `add` 객체를 얹는다 — 가드 UPDATE 한 문장 안에서 현재 행에 적용된다.
 */
function patchSignals(add: Record<string, unknown>, drop: readonly string[] = []): SQL {
  const base = drop.reduce<SQL>((acc, k) => sql`(${acc} - ${k}::text)`, sql`${citations.signals}`);
  return sql`(${base} || ${JSON.stringify(add)}::jsonb)`; // 괄호 — 바깥에서 `-`(||보다 우선순위가 높다)를 이어 붙여도 이 덩어리에 걸리게
}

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

/** 지금 행의 발췌가 이 원문과 같다(발췌 없음 = 빈 문자열) — LLM 판정 쓰기의 가드(읽은 뒤 재구축이 발췌를 바꿨으면 옛 판정을 붙이지 않는다). */
export function sameExcerptSql(excerpt: string): SQL {
  return sql`coalesce(${citations.signals} ->> 'excerpt', '') = ${excerpt}::text`;
}

/**
 * 신원 판정(승인·거절) 한 벌 — pending 가드 UPDATE **한 문장**(읽기 없음) + `signals.prev = { status: "pending", tier }`. `extra`는 signals에
 * 덧붙일 키(LLM 판정의 identityLlm·decidedBy — 사람 판정은 없음). 이미 pending이 아니면(사람·재구축·다른 회차) 덮지 않고 not_pending.
 * `opts.expectedExcerpt`(LLM 인입만 — 판정 때 읽은 발췌 원문, 없으면 빈 문자열)가 있으면 지금 행의 발췌가 그것과 같을 때만 쓴다
 * (SELECT와 UPDATE 사이에 재구축이 발췌를 바꿨으면 옛 발췌로 낸 판정이 새 발췌에 붙지 않게 — 그때도 not_pending). 사람 판정은 넘기지 않는다
 * (사람은 화면에 보이는 지금 카드를 판정한다).
 * db는 트랜잭션이어도 된다(LLM 인입이 묶음 전체를 한 트랜잭션으로 부른다).
 */
export async function decideCitationIdentity(
  db: Db,
  citingId: string,
  citedId: string,
  approve: boolean,
  extra: Record<string, unknown> = {},
  opts: { expectedExcerpt?: string } = {},
): Promise<"approved" | "rejected" | "not_pending"> {
  const wherePending = and(
    eq(citations.citingId, citingId), eq(citations.citedId, citedId), eq(citations.status, "pending"),
    opts.expectedExcerpt !== undefined ? sameExcerptSql(opts.expectedExcerpt) : undefined,
  );
  // prev는 갱신 문장 안에서 **지금 행의** tier로 만든다(읽은 뒤 재구축이 tier를 바꿨어도 되돌리기가 판정 직전 값으로 간다).
  const prevSql = sql`jsonb_build_object('prev', jsonb_build_object('status', 'pending', 'tier', ${citations.tier}))`;
  const [updated] = await db
    .update(citations)
    .set({
      status: approve ? "approved" : "rejected",
      decidedAt: new Date(),
      signals: sql`${patchSignals(extra)} || ${prevSql}`,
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
    const [row] = await db.select({ status: citations.status }).from(citations).where(whereNature);
    if (!row) return "not_pending";
    // prev = 지금 행의 status·tier + 덮어쓸 신호 키 중 **있던 것만**(jsonb_strip_nulls — 없던 키는 없음으로 복원) — 갱신 문장 안에서 만든다.
    const prevSql = sql`jsonb_build_object('prev', jsonb_build_object('status', ${citations.status}, 'tier', ${citations.tier},
      'signals', jsonb_strip_nulls(jsonb_build_object(${sql.join(PREV_SIGNAL_KEYS.map((k) => sql`${k}::text, ${citations.signals} -> ${k}::text`), sql`, `)}))))`;
    const [updated] = await db
      .update(citations)
      .set({ status: "approved", tier: decision, signals: sql`${patchSignals({ needsLlm: false, userTier: decision })} || ${prevSql}`, decidedAt: new Date() })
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
 * decidedBy 제거(사람 대기로 — 머리 주석)하고, 같은 트랜잭션에서 그 판정 날짜(로컬)의 스포트라이트 citation_verified 카드를 닫는다
 * (closeCitationVerifiedCard).
 * 결과: 복원된 status 또는 not_found(판정 없음·prev 없음).
 */
export async function undoCitationDecision(
  db: Db, citingId: string, citedId: string, now: Date = new Date(),
): Promise<"pending" | "auto" | "not_found"> {
  // 되돌리기와 카드 닫기는 한 트랜잭션(출처 지정 해제 unassignVenueByUser와 같은 모양) — 카드 닫기가 던지면 되돌리기도 없던 일이 된다.
  // 따로 커밋하면 이미 되돌린 판정이 500으로 보이고, 다시 누르면 판정이 없어 404다.
  return db.transaction((tx) => undoInTx(tx as Db, citingId, citedId, now));
}

async function undoInTx(db: Db, citingId: string, citedId: string, now: Date): Promise<"pending" | "auto" | "not_found"> {
  const pair = and(eq(citations.citingId, citingId), eq(citations.citedId, citedId));
  const [row] = await db
    .select({ signals: citations.signals, status: citations.status, decidedAt: citations.decidedAt })
    .from(citations)
    .where(and(pair, inArray(citations.status, ["approved", "rejected"])));
  if (!row) return "not_found";
  const sig = (row.signals ?? {}) as Record<string, unknown>;
  const prev = parseCitationPrev(sig.prev);
  if (!prev) return "not_found";
  const drop: string[] = ["prev"];
  const add: Record<string, unknown> = {};
  if (row.status === "approved" && prev.signals) {
    // 성격 확정이었다(prev.signals가 있다) — 덮어쓴 키를 판정 전으로(있던 것만 되살리고 없던 키는 지운 채로).
    drop.push(...PREV_SIGNAL_KEYS);
    Object.assign(add, prev.signals);
  }
  let signals = patchSignals(add, drop);
  if (sig.decidedBy === "llm") {
    // 사람이 LLM 판정을 뒤집었다 — LLM은 이 쌍을 다시 판정하지 않는다(판정 기록은 지금 행 값 그대로 두고 표지만 세운다).
    signals = sql`(${signals} - 'decidedBy'::text) || jsonb_build_object('identityLlm',
      coalesce(${citations.signals} -> 'identityLlm', '{}'::jsonb) || '{"overruled": true}'::jsonb)`;
  }
  const [updated] = await db
    .update(citations)
    .set({ status: prev.status, tier: prev.tier, signals, decidedAt: null })
    .where(and(pair, eq(citations.status, row.status)))
    .returning();
  if (!updated) return "not_found";
  if (sig.decidedBy === "llm" && row.decidedAt != null) await closeCitationVerifiedCard(db, row.decidedAt, now);
  return prev.status;
}

/**
 * LLM 판정을 되돌린 날의 스포트라이트 카드(citation_verified — 로컬 날짜 하루 = 한 장, 키 citationVerifiedCardKey)를 바로 닫는다. 다음 잡
 * 회차를 기다리면 사실이 아닌 수("N건 확인")가 그때까지(되돌리기는 흔적이 없어 최대 24시간) 남는다.
 *   · 그날 LLM 판정이 더 남아 있지 않다 → 재료가 사라졌다: expireByKeys(active·숨김 모두 — 출처 지정 해제가 소식 카드를 닫는 것과 같은 길).
 *   · 남아 있다 → active만 닫는다. 다음 회차에 같은 키가 줄어든 수로 되살아난다(store 불변식 ③). 숨긴 카드는 그대로 둔다 — 닫으면 다음
 *     회차의 되살림이 숨김을 풀어 버린다(불변식 ②).
 */
async function closeCitationVerifiedCard(db: Db, decidedAt: Date, now: Date): Promise<void> {
  const dayStart = new Date(decidedAt.getFullYear(), decidedAt.getMonth(), decidedAt.getDate());
  const dayEnd = new Date(decidedAt.getFullYear(), decidedAt.getMonth(), decidedAt.getDate() + 1);
  const [left] = await db.select({ id: citations.citingId }).from(citations)
    .where(and(CITATION_LLM_DECIDED, gte(citations.decidedAt, dayStart), lt(citations.decidedAt, dayEnd))).limit(1);
  const key = citationVerifiedCardKey(localDayKey(decidedAt));
  await expireByKeys(db, [key], now, left ? { activeOnly: true } : {});
}
