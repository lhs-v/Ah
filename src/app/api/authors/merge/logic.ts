/**
 * POST /api/authors/merge 본체(저자 스펙 §17.4 — 인박스 저자 흐름의 "이 두 저자는 같은 사람인가?" 카드):
 *   { action: "merge", canonicalId, absorbedId }  같은 사람 — 합치기(출처 user · 근거 = 그 쌍의 카드 근거 + 인박스)
 *   { action: "undo_merge", relationId }           합치기 되돌리기(정확히 되감는다 — merge.ts undoAuthorMerge)
 *   { action: "distinct", a, b }                   다른 사람(판단 하나 — 카드가 다시 오지 않는다)
 *   { action: "undo_distinct", relationId }        그 판단 걷기(카드가 돌아온다)
 * 쓰기는 src/authors/merge.ts(관계는 relations.ts 한 길) — 여기는 형식 검사와 문구만.
 */
import { and, eq, or } from "drizzle-orm";
import { authorMergeCandidates } from "@/db/schema";
import type { Db } from "@/db/client";
import { isUuid } from "@/lib/uuid";
import { MERGE_REFUSAL_TEXT, markAuthorsDistinct, mergeAuthors, undoAuthorMerge, undoAuthorsDistinct } from "@/authors/merge";

export type MergeApiResult =
  | { ok: true; relationId: string }
  | { ok: true; undone: true }
  | { ok: false; status: 400 | 404 | 409; error: string };

const bad = (error: string): MergeApiResult => ({ ok: false, status: 400, error });

/** 카드 근거 — 그 쌍의 카드 행(어느 방향이든). 없으면 null(카드 밖에서 부른 합치기). */
async function cardEvidence(db: Db, a: string, b: string): Promise<Record<string, unknown> | null> {
  const [row] = await db.select({ evidence: authorMergeCandidates.evidence }).from(authorMergeCandidates).where(or(
    and(eq(authorMergeCandidates.canonicalId, a), eq(authorMergeCandidates.absorbedId, b)),
    and(eq(authorMergeCandidates.canonicalId, b), eq(authorMergeCandidates.absorbedId, a)),
  )).limit(1);
  return row?.evidence ?? null;
}

export async function handleAuthorMerge(db: Db, body: Record<string, unknown> | null, now: Date = new Date()): Promise<MergeApiResult> {
  const action = body?.action;
  if (action === "merge") {
    const { canonicalId, absorbedId } = body as { canonicalId?: unknown; absorbedId?: unknown };
    if (!isUuid(canonicalId) || !isUuid(absorbedId)) return bad("canonicalId·absorbedId는 uuid여야 합니다");
    const r = await mergeAuthors(db, {
      absorbedId, canonicalId, source: "user",
      evidence: { decidedIn: "inbox", rule: await cardEvidence(db, canonicalId, absorbedId) },
    });
    if (!r.ok) return { ok: false, status: r.reason === "missing" ? 404 : 409, error: MERGE_REFUSAL_TEXT[r.reason] };
    return { ok: true, relationId: r.relationId };
  }
  if (action === "undo_merge") {
    const { relationId } = body as { relationId?: unknown };
    if (!isUuid(relationId)) return bad("relationId는 uuid여야 합니다");
    const r = await undoAuthorMerge(db, { relationId, by: "user", at: now });
    if (!r.ok) {
      return r.reason === "not_found"
        ? { ok: false, status: 404, error: "되돌릴 합치기가 없습니다(이미 되돌렸거나 없는 기록)" }
        : { ok: false, status: 409, error: "합친 저자가 그 뒤 다른 저자와 다시 합쳐졌습니다 — 그 합치기를 먼저 되돌리세요" };
    }
    return { ok: true, undone: true };
  }
  if (action === "distinct") {
    const { a, b } = body as { a?: unknown; b?: unknown };
    if (!isUuid(a) || !isUuid(b)) return bad("a·b는 uuid여야 합니다");
    const r = await markAuthorsDistinct(db, { a, b, evidence: { decidedIn: "inbox", rule: await cardEvidence(db, a, b) } });
    if (!r.ok) {
      return r.reason === "missing" ? { ok: false, status: 404, error: MERGE_REFUSAL_TEXT.missing }
        : r.reason === "same_row" ? bad(MERGE_REFUSAL_TEXT.same_row)
        : { ok: false, status: 409, error: MERGE_REFUSAL_TEXT.already_merged };
    }
    return { ok: true, relationId: r.relationId };
  }
  if (action === "undo_distinct") {
    const { relationId } = body as { relationId?: unknown };
    if (!isUuid(relationId)) return bad("relationId는 uuid여야 합니다");
    const r = await undoAuthorsDistinct(db, { relationId, at: now });
    return r.ok ? { ok: true, undone: true } : { ok: false, status: 404, error: "되돌릴 판단이 없습니다(이미 되돌렸거나 없는 기록)" };
  }
  return bad("action은 merge·undo_merge·distinct·undo_distinct만 허용됩니다");
}
