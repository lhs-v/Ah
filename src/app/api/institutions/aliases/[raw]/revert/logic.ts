/**
 * POST /api/institutions/aliases/[raw]/revert 본체(기관 스펙 §6 표 3행 · §3.3 "되돌리기는 최신 행만").
 * 저자 identity-revert/logic.ts 동형이되 **인자가 raw 하나**다: 대상을 사용자가 지목하지 않고 서버가
 * 최신 행을 고르므로, 저자 쪽의 스택 규율 409(NEWER_ROW_FIRST)가 구조적으로 불필요하다
 * (화면도 최신 1행에만 버튼을 단다 — §8 별칭 표).
 *
 * 대상 = 같은 raw의 원장 **created_at desc 1행**(D16). id는 `defaultRandom()` uuid라 삽입 순서를 담지
 * 않으므로 동률 가르기(`desc(id)`)를 쓰지 않는다 — 한 트랜잭션이 이 raw의 원장 행을 둘 만들지 않으니
 * (재지정 1행·revert 1행) 같은 시각의 두 행이 애초에 생기지 않는다.
 *
 * 그 1행을 놓고 셋으로 갈린다(D8 — T6 `canRevert = latest != null ∧ revertedById == null ∧ action !== "revert"`와
 * 같은 술어를 서버가 강제한다):
 *   · action='revert'  → 409. 되돌리기의 되돌리기는 "무르기"가 아니라 새 지정이다 — 재지정 API가 그 길이고,
 *     자동 판정으로 되돌리고 싶으면 repromote다. (저자 REVERTIBLE_ACTIONS가 'revert'를 뺀 것과 같은 판단이되,
 *     저자는 그 행을 **건너뛰고** 아래 행을 집는 반면 여기선 **막는다** — 별칭의 스택을 한 겹 넘게 되감으면
 *     화면의 "최신 1행" 표시와 서버 상태가 어긋난다.)
 *   · reverted_by_id 있음 → 404. 경쟁 창·찢어진 원장(시계 역전·수동 SQL) 방어.
 *   · promote·reassign·skip → 되돌린다. **actor는 가르지 않는다**: rule·llm·user 어느 결정이든 사람이 무를 수
 *     있어야 별칭 표가 탈출구 노릇을 한다(저자 쪽이 actor='llm'만 허용한 건 authors 정체성 튜플엔 "다시 지정"이라는
 *     더 나은 탈출구가 있어서다).
 *
 * 복원 = before_id 하나(+ source='manual' §3.3 명문). before_id가 null이면 "아직 못 접음"으로 되돌아가는데,
 * source는 manual이라 승격 버킷(source='pending')에 **다시 들어가지 않는다** — 자동 재판정을 원하면
 * repromote(§6 표 4행)가 그 길이다. 이 쌍이 "무르기"와 "다시 묻기"를 가른다.
 * 예외(2026-10-04 인박스): 사람 재지정·"기관 아님" 행은 evidence.prev에 직전 source·verify_attempts·decided_at을 남긴다 —
 * 그 칸이 있으면 별칭 상태를 **통째로** 복원한다(무르기는 판단 전으로 — 자동 처리가 포기한 표기는 다시 인박스 대기). 칸이 없는
 * 옛 행·LLM 행은 위 규칙 그대로. 그 재지정이 새 기관을 만들었고(evidence.created) 그 기관이 이제 비었으면 함께 지운다.
 * 끝에 rebuildPaperInstitutions(파생의 원천 한 곳 — §3.4).
 *
 * revisionId(선택 — 2026-10-04 인박스 최종 리뷰 S4): 인박스 카드의 되돌리기는 자기 결정(PATCH 응답의 원장 행 id)을 싣는다.
 * 그 행이 지금 최신이 아니면(그 뒤에 표·자동 처리가 다른 결정을 쌓았다) 409 NEWER_DECISION_ERROR — "최신 행"을 무르면
 * 사용자가 누른 그 결정이 아니라 남의 결정을 무르게 된다. revisionId가 없으면(기관 페이지 표) 위 규칙 그대로.
 */
import { and, count, desc, eq, or } from "drizzle-orm";
import { entitySections, institutionAliases, institutionAliasRevisions, institutions, paperInstitutions } from "@/db/schema";
import type { Db } from "@/db/client";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { loadAliasForUpdate, readAliasPrevState, ALIAS_NOT_FOUND } from "../../../institution-api";
import { isUuid } from "@/lib/uuid";
import { deleteInstitutionRelations } from "@/institutions/relations";

export type RevertAliasResult =
  | { ok: true; raw: string; revisionId: string; restoredId: string | null; links: number; removedInstitution: boolean }
  | { ok: false; status: 400 | 404 | 409; error: string; message?: string }; // 404 = { error: "not_found", message }(감사 B6)

export const NO_REVERTIBLE_ROW = "되돌릴 수 있는 원장 행이 없습니다(아직 되돌리지 않은 promote/reassign/skip 행만)";
export const REVERT_OF_REVERT_ERROR = "되돌리기 행은 다시 되돌릴 수 없습니다 — 새로 재지정하세요";
export const NEWER_DECISION_ERROR = "그 뒤에 다른 결정이 있습니다";

export async function revertAlias(db: Db, raw: unknown, revisionId?: unknown): Promise<RevertAliasResult> {
  if (typeof raw !== "string" || raw.trim() === "") {
    return { ok: false, status: 400, error: "raw는 비어 있지 않은 문자열이어야 합니다" };
  }
  if (revisionId !== undefined && revisionId !== null && !isUuid(revisionId)) {
    return { ok: false, status: 400, error: "revisionId는 uuid여야 합니다" };
  }
  const expected = typeof revisionId === "string" ? revisionId : null;
  return db.transaction(async (tx): Promise<RevertAliasResult> => {
    const alias = await loadAliasForUpdate(tx, raw); // FOR UPDATE — 러너 가드 UPDATE와의 경쟁 창을 닫는다(before_id 정합)
    if (alias == null) return { ok: false, status: 404, error: "not_found", message: ALIAS_NOT_FOUND };

    const [latest] = await tx.select().from(institutionAliasRevisions)
      .where(eq(institutionAliasRevisions.raw, raw))
      .orderBy(desc(institutionAliasRevisions.createdAt))
      .limit(1);
    if (!latest) return { ok: false, status: 404, error: "not_found", message: NO_REVERTIBLE_ROW };
    if (expected != null && latest.id !== expected) return { ok: false, status: 409, error: NEWER_DECISION_ERROR };
    if (latest.action === "revert") return { ok: false, status: 409, error: REVERT_OF_REVERT_ERROR };
    if (latest.revertedById != null) return { ok: false, status: 404, error: "not_found", message: NO_REVERTIBLE_ROW };

    const restoredId = latest.beforeId;
    // evidence.prev(사람 재지정·기관 아님이 남긴 직전 상태)가 있으면 source·시도 수·결정 시각까지 그대로 — 없으면(옛 행·
    // LLM 행) 예전 규칙(manual·0·now).
    const prev = readAliasPrevState(latest.evidence);
    await tx.update(institutionAliases)
      .set(prev
        ? { institutionId: restoredId, source: prev.source, decidedAt: prev.decidedAt ? new Date(prev.decidedAt) : null, verifyAttempts: prev.verifyAttempts }
        : { institutionId: restoredId, source: "manual", decidedAt: new Date(), verifyAttempts: 0 })
      .where(eq(institutionAliases.raw, raw));

    const [revertRow] = await tx.insert(institutionAliasRevisions).values({
      raw, action: "revert", beforeId: alias.institutionId, afterId: restoredId,
      reason: `사용자 되돌리기 #${latest.id}`, evidence: null, actor: "user",
    }).returning({ id: institutionAliasRevisions.id });
    await tx.update(institutionAliasRevisions)
      .set({ revertedById: revertRow.id })
      .where(eq(institutionAliasRevisions.id, latest.id));

    const { links } = await rebuildPaperInstitutions(tx);

    // 그 재지정이 만든 새 기관(evidence.created · after_id)이 이제 빈 기관이면 지운다 — 출처 해제의 "새로 만든 빈 출처 삭제"
    // (src/ingest/venues.ts unassignVenueByUser)와 같은 규칙. 재구축 **뒤**라 paper_institutions FK가 비어 있다.
    let removedInstitution = false;
    if (latest.action === "reassign" && latest.afterId != null && hasCreated(latest.evidence)) {
      removedInstitution = await dropIfEmpty(tx, latest.afterId);
    }
    return { ok: true, raw, revisionId: revertRow.id, restoredId, links, removedInstitution };
  });
}

const hasCreated = (evidence: unknown): boolean => {
  const c = (evidence as { created?: unknown } | null)?.created;
  return c != null && typeof c === "object";
};

/**
 * 빈 기관 판정 — 다른 표기·서재 논문(재구축 뒤 paper_institutions)·하위/흡수 관계가 하나도 없고, 검증기·사용자가 아직 손대지
 * 않았을 때(프로필 미수렴·갱신 요청 없음·절 없음)만 지운다. 하나라도 있으면 남긴다(만든 뒤 쌓인 것을 되돌리기가 지우지 않는다).
 */
async function dropIfEmpty(tx: Db, id: string): Promise<boolean> {
  const [inst] = await tx.select().from(institutions).where(eq(institutions.id, id)).limit(1);
  if (!inst || inst.profileCheckedAt != null || inst.profileRefreshRequestedAt != null) return false;
  const [{ n: aliasN }] = await tx.select({ n: count() }).from(institutionAliases).where(eq(institutionAliases.institutionId, id));
  const [{ n: linkN }] = await tx.select({ n: count() }).from(paperInstitutions).where(eq(paperInstitutions.institutionId, id));
  const [{ n: relN }] = await tx.select({ n: count() }).from(institutions)
    .where(or(eq(institutions.parentId, id), eq(institutions.mergedIntoId, id)));
  const [{ n: sectionN }] = await tx.select({ n: count() }).from(entitySections)
    .where(and(eq(entitySections.entityKind, "institution"), eq(entitySections.entityId, id)));
  if (Number(aliasN) + Number(linkN) + Number(relN) + Number(sectionN) > 0) return false;
  await deleteInstitutionRelations(tx, id); // 그 기관이 주어인 관계(상위·흡수) — 목적어 쪽은 FK cascade
  const gone = await tx.delete(institutions).where(eq(institutions.id, id)).returning({ id: institutions.id });
  return gone.length > 0;
}
