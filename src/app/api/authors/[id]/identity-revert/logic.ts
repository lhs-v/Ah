/**
 * POST /api/authors/[id]/identity-revert { revisionId } 본체(저자 스펙 §5.3 — 결정 3 "자동 교정하되 사용자가
 * 되돌릴 수 있게"). 되돌리기의 단위는 **원장 행**이다(authors 컬럼 이전값 하나는 2회 이상 교정의 이력을
 * 잃는다 — §3.2 근거).
 *
 * 대상 술어(전부 WHERE에 — 더블클릭·경쟁 창에서 같은 행을 두 번 되돌리는 것은 reverted_by_id IS NULL이
 * 0행으로 끝낸다): actor='llm' ∧ action ∈ {verify, correct, profile_set} ∧ reverted_by_id IS NULL ∧ 같은
 * 저자. user 행(setS2·revert)은 되돌리기 대상이 아니다 — 사람은 다시 지정하면 된다.
 *
 * **최신 행부터(LIFO)** — 아직 안 되돌린 llm 행이 대상보다 뒤에 있으면 409로 끊는다(무쓰기). 옛 행의
 * before 6키만 복원하면 원장이 현실과 갈라진다: verify(before A) → correct(A→B · C 컬럼 null · 이후
 * authors 잡 수확이 B의 지표로 채움) 뒤에 1행을 되돌리면 s2=A는 돌아오는데 isCorrect가 false라 B의 h-index·
 * 스냅샷이 A 위에 남고 verdict는 corrected, 2행은 여전히 "서 있는" 행으로 보인다. 되돌리기를 스택으로
 * 두면 각 단계가 자기 before로만 되감긴다. 동시각(PGlite ms 해상도)은 id로 가른다.
 *
 * 복원 = before 스냅샷의 **6키만**(s2AuthorId·s2IdAliases·name·aliases(→ 0076부터 정체성 층 이름 identity_aliases — 캐시 aliases는 다시 계산)·
 * currentAffiliation·links). 대칭이라
 * 옛 id는 alias에서 빠지고 현 id는 alias에 들어가지 않는다. correct 되돌리기는 추가로 C 컬럼을 null
 * (지표 4·s2 층·스냅샷 2 — 교정과 같은 집합: 그 사이 authors 잡 수확이 채운 "새 인물"의 수치를 남기지 않는다)
 * + identity_verdict 'reverted'. verify·profile_set 되돌리기는 verdict·지표를 안 건드린다(§5.4 ③).
 *
 * **identity_checked_at 유지** — 내리면 최초 버킷에 재선정되어 같은 교정을 다시 한다(자동 재교정 루프).
 * 재검증은 사용자 명시 행위(reverify API)로만.
 */
import { and, eq, gt, inArray, isNull, ne, or } from "drizzle-orm";
import { authorIdentityRevisions, authors, type IdentitySnapshot } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import { identitySnapshotOf, loadAuthorIdentity, s2IdTakenByOther } from "../author-identity";
import { isUuid } from "@/lib/uuid";
import { revertAuthorAffiliation } from "@/institutions/relations";
import { refreshAuthorAliases } from "@/authors/aliases";

export type RevertResult =
  | { ok: true; revisionId: string; restored: IdentitySnapshot }
  | { ok: false; status: 400 | 404 | 409; error: string; message?: string }; // 404 = { error: "not_found", message }(감사 B6)

/** 되돌릴 수 있는 llm action — 'revert' 자체는 대상이 아니다(되돌리기의 되돌리기는 원 행을 다시 세우는 게 아니라 새 지정이다). */
const REVERTIBLE_ACTIONS = ["verify", "correct", "profile_set"] as const;

/** 스택 규율 위반 문구 — 화면(정체성 블록)은 애초에 최신 1행에만 버튼을 다니, 이건 경쟁 창의 방어선이다. */
export const NEWER_ROW_FIRST = "먼저 최신 행을 되돌리세요";

/** 사람 확정 뒤의 자동 판정 되돌리기 거절 문구(2026-10-04 인박스 태스크 3·4 리뷰). */
export const HUMAN_AFTER = "사람이 확정한 뒤의 자동 판정은 되돌릴 수 없습니다 — 다시 지정하거나 재검증하세요";

export async function revertIdentityRevision(db: Db, authorId: string, revisionId: unknown): Promise<RevertResult> {
  if (!isUuid(authorId)) return { ok: false, status: 404, error: "not_found" }; // 경로 id 형식 오류 = 404(감사 A74 판정)
  if (!isUuid(revisionId)) return { ok: false, status: 400, error: "revisionId는 uuid 형식이어야 합니다" };

  return db.transaction(async (tx): Promise<RevertResult> => {
    const row = await loadAuthorIdentity(tx, authorId);
    if (row == null) return { ok: false, status: 404, error: "not_found", message: ENTITY_NOT_FOUND.author };

    const [target] = await tx
      .select()
      .from(authorIdentityRevisions)
      .where(and(
        eq(authorIdentityRevisions.id, revisionId),
        eq(authorIdentityRevisions.authorId, authorId),
        eq(authorIdentityRevisions.actor, "llm"),
        inArray(authorIdentityRevisions.action, [...REVERTIBLE_ACTIONS]),
        isNull(authorIdentityRevisions.revertedById),
      ))
      .limit(1);
    if (!target) {
      return {
        ok: false, status: 404, error: "not_found",
        message: "되돌릴 수 있는 원장 행이 없습니다(llm 행 · verify/correct/profile_set · 아직 되돌리지 않은 행만)",
      };
    }
    // 스택 규율 — 대상보다 뒤에 선 미되돌림 llm 행이 있으면 무쓰기 409(머리주석).
    const [newer] = await tx
      .select({ id: authorIdentityRevisions.id })
      .from(authorIdentityRevisions)
      .where(and(
        eq(authorIdentityRevisions.authorId, authorId),
        eq(authorIdentityRevisions.actor, "llm"),
        isNull(authorIdentityRevisions.revertedById),
        or(
          gt(authorIdentityRevisions.createdAt, target.createdAt),
          and(eq(authorIdentityRevisions.createdAt, target.createdAt), gt(authorIdentityRevisions.id, target.id)),
        ),
      ))
      .limit(1);
    if (newer) return { ok: false, status: 409, error: NEWER_ROW_FIRST };
    // 사람 확정 뒤 — 대상보다 뒤에 사람이 확정한 행(actor user ∧ action ≠ revert: 사람 확인·지정)이 있으면 무쓰기 409.
    // 그 앞의 자동 판정을 되감으면 사람이 확정한 정체성을 옛 before로 덮는다. 화면(author-labels newestRevertibleRevisionId)도
    // 같은 규칙으로 버튼을 달지 않는다 — 이건 경쟁 창·직접 호출의 방어선이다.
    const [human] = await tx
      .select({ id: authorIdentityRevisions.id })
      .from(authorIdentityRevisions)
      .where(and(
        eq(authorIdentityRevisions.authorId, authorId),
        eq(authorIdentityRevisions.actor, "user"),
        ne(authorIdentityRevisions.action, "revert"),
        or(
          gt(authorIdentityRevisions.createdAt, target.createdAt),
          and(eq(authorIdentityRevisions.createdAt, target.createdAt), gt(authorIdentityRevisions.id, target.id)),
        ),
      ))
      .limit(1);
    if (human) return { ok: false, status: 409, error: HUMAN_AFTER };

    const restored = target.before;
    if (restored == null) return { ok: false, status: 400, error: "복원할 before 스냅샷이 없는 행입니다" };

    // 옛 id 복원의 unique 사전 확인 — 점유면 409(행 병합 상황 §5.2). 위반을 DB에 맡기면 전체 롤백 +
    // 500이라 사용자에게 이유가 안 보인다.
    if (restored.s2AuthorId != null && (await s2IdTakenByOther(tx, restored.s2AuthorId, authorId))) {
      return {
        ok: false, status: 409,
        error: `옛 S2 id ${restored.s2AuthorId}를 다른 저자 행이 점유하고 있습니다 — 행 병합은 이 사이클 밖(스펙 §5.2)`,
      };
    }

    const current = identitySnapshotOf(row);
    const isCorrect = target.action === "correct";
    await tx
      .update(authors)
      .set({
        s2AuthorId: restored.s2AuthorId,
        s2IdAliases: restored.s2IdAliases,
        name: restored.name,
        // 정체성 층 이름을 복원하고 다른 표기 캐시는 원천에서 다시 맞춘다(저자 스펙 §17.3 — 0076 이전 행에는 identityAliases가 없어 그때의 aliases가 그 값이다).
        identityAliases: restored.identityAliases ?? restored.aliases,
        // currentAffiliation은 여기서 쓰지 않는다 — 관계 표(entity_relations)의 캐시라 아래 revertAuthorAffiliation이 관측을 거두고
        // 복원값을 사용자 관측으로 남긴 뒤 캐시를 다시 계산한다(기관 스펙 §16 — 쓰는 길 하나).
        links: restored.links,
        ...(isCorrect
          ? {
              identityVerdict: "reverted" as const,
              hIndex: null, paperCount: null, citationCount: null, authorFetchedAt: null,
              s2Affiliations: [], s2Homepage: null,
              profileSnapshot: null, profileSnapshotAtRefresh: null,
            }
          : {}),
        // identity_checked_at: 의도적으로 없음(유지 — 머리주석).
      })
      .where(eq(authors.id, authorId));
    await refreshAuthorAliases(tx, [authorId]);
    await revertAuthorAffiliation(tx, { authorId, revisionId: target.id, restored: restored.currentAffiliation, at: new Date() });

    const [revertRow] = await tx
      .insert(authorIdentityRevisions)
      .values({
        authorId, action: "revert", verdict: null,
        before: current, after: restored,
        reason: `사용자 되돌리기 #${target.id}`, evidence: null, actor: "user",
      })
      .returning({ id: authorIdentityRevisions.id });
    await tx
      .update(authorIdentityRevisions)
      .set({ revertedById: revertRow.id })
      .where(eq(authorIdentityRevisions.id, target.id));

    return { ok: true, revisionId: revertRow.id, restored };
  });
}
