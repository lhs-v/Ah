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
 *   · 발췌가 없는 쌍의 same·different → unsure로 강등(사유 CITATION_NO_EXCERPT_REASON — 매칭 근거만으로는 확정하지 않는다).
 *   · 답이 없다(파서가 일부만 읽음 · 번호·대조 키가 틀린 답을 버림 · 모델이 빠뜨림) → "못 읽음" — identityLlm.attempts + 1(시도 3회면 사람 대기).
 *   · 쓰기(판정·unsure·시도)는 모두 **발췌 가드**를 단다 — 지금 행의 발췌가 읽은 원문과 같을 때만(decideCitationIdentity expectedExcerpt ·
 *     sameExcerptSql). 트랜잭션 안의 SELECT와 UPDATE 사이에 재구축이 발췌를 바꿔도 옛 발췌로 낸 판정이 새 발췌에 붙지 않는다(그 쌍은 skipped).
 * 결정의 대조 키는 파서가 이미 대조했지만 여기서 한 번 더 본다(쌍 순서가 어긋난 판정이 다른 쌍에 붙지 않게 — 리뷰 1).
 * identityLlm = { verdict, reason, at, excerptHash(선별 때 발췌의 지문 — select.ts excerptHashOf), attempts }.
 * attempts는 판정이 난 쌍도 이번 시도를 센다(기록 — 선별은 verdict로 이미 빠진다).
 *
 * 반환 outcome "citationsChecked"(vCitationBatches) + 쌍 단위 items(same·different·unsure·unread → vSame·vDifferent·vUnsure·vUnread —
 * run-verify.ts가 더한다). 묶음의 쌍이 전부 skipped·stale이면 던지지 않는 failed(러너는 noteAttempt를 부르지 않는다).
 * noteCitationAttempt = 러너의 noteAttempt 훅. **cause "unparsed"(LLM이 답했는데 못 읽음)만** 묶음의 pending 쌍 중 발췌 지문이 선별 때
 * 그대로인 쌍만 attempts + 1(바뀐 쌍은 모델이 본 발췌가 아니다). cause "failed"
 * (호출 자체의 실패 — 공급자 오류·OAuth 만료 등 · buildPrompt/apply 예외)는 쌍 탓이 아니라 시도를 태우지 않는다(러너의 단위 억제가 재시도
 * 빈도를 묶는다. 한도 LimitError는 러너가 blocked로 따로 착지시켜 훅을 부르지 않는다 — src/jobs/runners/verify.ts).
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import { citations } from "@/db/schema";
import type { Db } from "@/db/client";
import type { VerifyOutcome } from "@/verify/verifier";
import { countsAsAttempt } from "@/verify/attempt";
import { decideCitationIdentity, sameExcerptSql } from "@/citations/decide";
import { excerptHashOf, pairCheckKeyOf, pairKeyOf, type CitationPair, type CitationTarget } from "./select";
import { CITATION_REASON_MAX, type CitationVerdict } from "./parse";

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

/** 쌍 + 판정 때 읽은 발췌 원문(없으면 빈 문자열). */
type PairWithExcerpt = CitationPair & { excerpt: string };

const excerptText = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * pending이고 **발췌가 읽은 그대로인** 쌍의 identityLlm.attempts + 1 — 다른 키는 그대로(단일 문장 jsonb 병합 — 읽고 쓰는 사이의 경합 없음).
 * 발췌 가드: 그 사이 재구축이 발췌를 바꾼 쌍은 이번 시도가 그 발췌를 본 것이 아니다(재구축이 기록을 지웠고 새 발췌로 다시 본다).
 */
async function bumpAttempts(db: Db, pairs: readonly PairWithExcerpt[]): Promise<void> {
  if (pairs.length === 0) return;
  const llm = sql`coalesce(${citations.signals} -> 'identityLlm', '{}'::jsonb)`;
  const next = sql`coalesce((${citations.signals} -> 'identityLlm' ->> 'attempts')::int, 0) + 1`;
  const sameExcerpt = sql`(${citations.citingId}, ${citations.citedId}, coalesce(${citations.signals} ->> 'excerpt', '')) in (${sql.join(
    pairs.map((p) => sql`(${p.citingId}::uuid, ${p.citedId}::uuid, ${p.excerpt}::text)`),
    sql`, `,
  )})`;
  await db.update(citations)
    .set({ signals: sql`${citations.signals} || jsonb_build_object('identityLlm', ${llm} || jsonb_build_object('attempts', ${next}))` })
    .where(and(sameExcerpt, eq(citations.status, "pending")));
}

/**
 * 러너의 noteAttempt 훅(머리 주석). "못 읽음"은 **선별 때와 발췌 지문이 같은 쌍만** 센다 — 그 사이 발췌가 바뀐 쌍은 모델이 본 발췌가
 * 아니다(프롬프트도 그 쌍을 싣지 않았다). 지금 행을 읽어 지문을 대조하고, 그 원문을 UPDATE 가드로 넘긴다(읽은 뒤의 재구축도 막는다).
 */
export async function noteCitationAttempt(db: Db, target: CitationTarget, cause: "unparsed" | "failed"): Promise<void> {
  if (!countsAsAttempt(cause)) return; // 호출 실패는 시도를 태우지 않는다(머리 주석 · 규칙 한 벌 — verify/attempt.ts)
  if (target.pairs.length === 0) return;
  const rows = await db.select({ citingId: citations.citingId, citedId: citations.citedId, signals: citations.signals })
    .from(citations).where(and(inPairs(target.pairs), eq(citations.status, "pending")));
  const excerptOf = new Map(rows.map((r) => [pairKeyOf(r), excerptText((r.signals as Record<string, unknown> | null)?.excerpt)]));
  const same = target.pairs.flatMap((p): PairWithExcerpt[] => {
    const excerpt = excerptOf.get(pairKeyOf(p));
    return excerpt !== undefined && excerptHashOf(excerpt) === p.excerptHash ? [{ ...p, excerpt }] : [];
  });
  await bumpAttempts(db, same);
}

/** 발췌가 없는 쌍의 same·different 답을 못 정함으로 내리는 사유(매칭 근거 — 성·연도·제목 토큰 — 만으로는 같은 논문이라 확정하지 않는다). */
export const CITATION_NO_EXCERPT_REASON = "발췌 없이 매칭 근거만으로는 확정하지 않는다";

export async function applyCitationVerdict(
  db: Db, target: CitationTarget, verdict: CitationVerdict, now: Date = new Date(),
): Promise<CitationApplyResult> {
  const byIndex = new Map(verdict.decisions.map((d) => [d.index, d]));
  return db.transaction(async (tx): Promise<CitationApplyResult> => {
    const rows = await tx.select({ citingId: citations.citingId, citedId: citations.citedId, signals: citations.signals })
      .from(citations).where(and(inPairs(target.pairs), eq(citations.status, "pending")));
    const sigOf = new Map(rows.map((r) => [pairKeyOf(r), (r.signals ?? {}) as Record<string, unknown>]));
    const n = { same: 0, different: 0, unsure: 0, unread: 0, skipped: 0, stale: 0 };
    const unread: PairWithExcerpt[] = [];
    for (const [i, p] of target.pairs.entries()) {
      const sig = sigOf.get(pairKeyOf(p));
      if (!sig) { n.skipped++; continue; }
      if (excerptHashOf(sig.excerpt) !== p.excerptHash) { n.stale++; continue; }
      const excerpt = excerptText(sig.excerpt); // 아래 UPDATE들의 발췌 가드(읽은 뒤 재구축이 바꿨으면 쓰지 않는다)
      const d = byIndex.get(i + 1);
      if (!d || d.key !== pairCheckKeyOf(p)) { unread.push({ ...p, excerpt }); continue; }
      const before = sig.identityLlm && typeof sig.identityLlm === "object" ? (sig.identityLlm as Record<string, unknown>) : {};
      const attempts = (typeof before.attempts === "number" ? before.attempts : 0) + 1;
      // 발췌 없는 쌍은 확정하지 않는다 — 같다·다르다도 못 정함으로(사람 대기).
      const noExcerpt = excerpt.trim() === "" && d.verdict !== "unsure";
      const verdict = noExcerpt ? "unsure" : d.verdict;
      const reason = noExcerpt ? `${CITATION_NO_EXCERPT_REASON} — ${d.reason}`.slice(0, CITATION_REASON_MAX) : d.reason;
      const identityLlm = { verdict, reason, at: now.toISOString(), excerptHash: p.excerptHash, attempts };
      if (verdict === "unsure") {
        const [u] = await tx.update(citations)
          .set({ signals: sql`${citations.signals} || jsonb_build_object('identityLlm', ${JSON.stringify(identityLlm)}::jsonb)` })
          .where(and(eq(citations.citingId, p.citingId), eq(citations.citedId, p.citedId), eq(citations.status, "pending"), sameExcerptSql(excerpt)))
          .returning({ citingId: citations.citingId });
        if (u) n.unsure++; else n.skipped++;
        continue;
      }
      const r = await decideCitationIdentity(
        tx, p.citingId, p.citedId, verdict === "same", { identityLlm, decidedBy: "llm" }, { expectedExcerpt: excerpt },
      );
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
