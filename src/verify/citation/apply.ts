/**
 * 인용 검증 인입(2026-10-04 인박스 스펙 §7 verify.citation 열) — 묶음 하나의 판정을 **한 트랜잭션**으로(verifier.ts apply 계약).
 *
 * 쌍마다(묶음 순서 = select 순서):
 *   · 지금 pending이 아니다(사람이 먼저 판정 · 재구축이 지움) → 건드리지 않는다(skipped — 사람 우선).
 *   · 발췌가 선별 때와 다르다(그 사이 재구축 — target의 excerptHash 대조) → 판정을 버린다(stale — 시도도 세지 않는다: 재구축이 기록을
 *     지웠고 다음 회차에 새 발췌로 다시 본다).
 *   · same → approved · different → rejected — 사람 판정과 **같은 함수**(src/citations/decide.ts decideCitationIdentity: pending 가드 UPDATE ·
 *     signals.prev 저장 · 바꾸는 키만 jsonb 병합)에 identityLlm·decidedBy "llm"을 얹는다. 그래서 기존 [되돌리기](POST /api/reconcile/undo)가
 *     그대로 되돌리고, 되돌리면 overruled가 서 사람 대기로 간다.
 *   · unsure → pending 유지 + identityLlm.verdict = "unsure"(사람 대기 — 인박스 카드가 사유를 보인다).
 *   · 답이 없다(파서가 일부만 읽음 · 번호·대조 키가 틀린 답을 버림 · 모델이 빠뜨림) → "못 읽음" — identityLlm.attempts + 1(시도 3회면 사람 대기).
 * 결정의 대조 키는 파서가 이미 대조했지만 여기서 한 번 더 본다(쌍 순서가 어긋난 판정이 다른 쌍에 붙지 않게 — 리뷰 1).
 * identityLlm = { verdict, reason, at, excerptHash(선별 때 발췌의 지문 — select.ts excerptHashOf), attempts }.
 * attempts는 판정이 난 쌍도 이번 시도를 센다(기록 — 선별은 verdict로 이미 빠진다).
 *
 * 반환 outcome "citationsChecked"(vCitationBatches) + 쌍 단위 items(same·different·unsure·unread → vSame·vDifferent·vUnsure·vUnread —
 * run-verify.ts가 더한다). 묶음의 쌍이 전부 skipped·stale이면 던지지 않는 failed(러너는 noteAttempt를 부르지 않는다).
 * noteCitationAttempt = 러너의 noteAttempt 훅. **cause "unparsed"(LLM이 답했는데 못 읽음)만** 묶음의 pending 쌍 attempts + 1. cause "failed"
 * (호출 자체의 실패 — 공급자 오류·OAuth 만료 등 · buildPrompt/apply 예외)는 쌍 탓이 아니라 시도를 태우지 않는다(러너의 단위 억제가 재시도
 * 빈도를 묶는다. 한도 LimitError는 러너가 blocked로 따로 착지시켜 훅을 부르지 않는다 — src/jobs/runners/verify.ts).
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import { citations } from "@/db/schema";
import type { Db } from "@/db/client";
import type { VerifyOutcome } from "@/verify/verifier";
import { decideCitationIdentity } from "@/citations/decide";
import { excerptHashOf, pairCheckKeyOf, pairKeyOf, type CitationPair, type CitationTarget } from "./select";
import type { CitationVerdict } from "./parse";

export type CitationApplyResult = VerifyOutcome & {
  same: number; different: number; unsure: number; unread: number;
  /** 사람이 먼저 판정했거나 재구축이 지운 쌍(건드리지 않았다). */
  skipped: number;
  /** 선별 뒤 발췌가 바뀌어 판정을 버린 쌍(다음 회차에 다시 본다). */
  stale: number;
  /** 파서가 버린 항목 수(번호 밖·대조 키 틀림·중복·어휘 밖·사유 없음). */
  dropped: number;
};

function inPairs(pairs: readonly CitationPair[]): SQL {
  return sql`(${citations.citingId}, ${citations.citedId}) in (${sql.join(
    pairs.map((p) => sql`(${p.citingId}::uuid, ${p.citedId}::uuid)`),
    sql`, `,
  )})`;
}

/** pending인 쌍의 identityLlm.attempts + 1 — 다른 키는 그대로(단일 문장 jsonb 병합 — 읽고 쓰는 사이의 경합 없음). */
async function bumpAttempts(db: Db, pairs: readonly CitationPair[]): Promise<void> {
  if (pairs.length === 0) return;
  const llm = sql`coalesce(${citations.signals} -> 'identityLlm', '{}'::jsonb)`;
  const next = sql`coalesce((${citations.signals} -> 'identityLlm' ->> 'attempts')::int, 0) + 1`;
  await db.update(citations)
    .set({ signals: sql`${citations.signals} || jsonb_build_object('identityLlm', ${llm} || jsonb_build_object('attempts', ${next}))` })
    .where(and(inPairs(pairs), eq(citations.status, "pending")));
}

export async function noteCitationAttempt(db: Db, target: CitationTarget, cause: "unparsed" | "failed"): Promise<void> {
  if (cause !== "unparsed") return; // 호출 실패는 시도를 태우지 않는다(머리 주석)
  await bumpAttempts(db, target.pairs);
}

export async function applyCitationVerdict(
  db: Db, target: CitationTarget, verdict: CitationVerdict, now: Date = new Date(),
): Promise<CitationApplyResult> {
  const byIndex = new Map(verdict.decisions.map((d) => [d.index, d]));
  return db.transaction(async (tx): Promise<CitationApplyResult> => {
    const rows = await tx.select({ citingId: citations.citingId, citedId: citations.citedId, signals: citations.signals })
      .from(citations).where(and(inPairs(target.pairs), eq(citations.status, "pending")));
    const sigOf = new Map(rows.map((r) => [pairKeyOf(r), (r.signals ?? {}) as Record<string, unknown>]));
    const n = { same: 0, different: 0, unsure: 0, unread: 0, skipped: 0, stale: 0 };
    const unread: CitationPair[] = [];
    for (const [i, p] of target.pairs.entries()) {
      const sig = sigOf.get(pairKeyOf(p));
      if (!sig) { n.skipped++; continue; }
      if (excerptHashOf(sig.excerpt) !== p.excerptHash) { n.stale++; continue; }
      const d = byIndex.get(i + 1);
      if (!d || d.key !== pairCheckKeyOf(p)) { unread.push(p); continue; }
      const before = sig.identityLlm && typeof sig.identityLlm === "object" ? (sig.identityLlm as Record<string, unknown>) : {};
      const attempts = (typeof before.attempts === "number" ? before.attempts : 0) + 1;
      const identityLlm = { verdict: d.verdict, reason: d.reason, at: now.toISOString(), excerptHash: p.excerptHash, attempts };
      if (d.verdict === "unsure") {
        const [u] = await tx.update(citations)
          .set({ signals: sql`${citations.signals} || jsonb_build_object('identityLlm', ${JSON.stringify(identityLlm)}::jsonb)` })
          .where(and(eq(citations.citingId, p.citingId), eq(citations.citedId, p.citedId), eq(citations.status, "pending")))
          .returning({ citingId: citations.citingId });
        if (u) n.unsure++; else n.skipped++;
        continue;
      }
      const r = await decideCitationIdentity(tx, p.citingId, p.citedId, d.verdict === "same", { identityLlm, decidedBy: "llm" });
      if (r === "not_pending") n.skipped++;
      else if (r === "approved") n.same++;
      else n.different++;
    }
    await bumpAttempts(tx, unread);
    n.unread = unread.length;
    const base = {
      slug: target.batchId, cards: n.same + n.different, ...n, dropped: verdict.dropped,
      items: { same: n.same, different: n.different, unsure: n.unsure, unread: n.unread },
    };
    if (n.skipped + n.stale === target.pairs.length) {
      return { ...base, outcome: "failed", failReason: "묶음의 쌍이 모두 이미 판정됐거나 발췌가 바뀌었다(사람 우선 · 다음 회차에 다시)" };
    }
    return { ...base, outcome: "citationsChecked" };
  });
}
