/**
 * POST /api/authors/[id]/identity { action: 'setS2', s2AuthorId } 본체(저자 스펙 §5.3) — 사람이 S2 정체성을
 * 직접 정한다(ambiguous 판정·오해소 의심의 수동 탈출구 — §5.2 "수동 S2 id 지정 API로 감당").
 *
 * 러너 mismatch 경로(src/verify/author/apply.ts — T5)와 같은 사전 확인 (i)(ii)를 적용한다. (iii) 겹침
 * 조건은 사람 판정이라 면제. 통과 시:
 *   s2_author_id ← 후보 · 옛 id → s2_id_aliases 승계(§8.3 — harvestPaper의 resolveAuthor가 옛 id로 와도
 *   같은 행) · identity_verdict 'confirmed' · verify_attempts 0 · **C 컬럼은 null로만**(지표 4·
 *   s2_affiliations []·s2_homepage·스냅샷 2 — 남의 수치·논문 목록을 남기지 않는다, §10 소유권 표) ·
 *   원장 correct 행(actor user, before/after 튜플 전량).
 * identity_checked_at은 **없으면 세운다**(있으면 유지): 사람이 먼저 정했으면 러너 initial 회차(identity
 * 판정 포함)가 뒤에 와서 덮으면 안 되고(apply initial 가드 `identity_checked_at IS NULL`이 0행), 갱신
 * 버튼(refresh 409 술어)이 열려야 한다(§5.3 "버튼 갱신이 열린다"). 첫 프로필은 재수확 뒤 버튼으로.
 *
 * (i)는 주입 deps라 **트랜잭션 앞**에서 부른다(benchmark/apply.ts "HTTP 실측은 트랜잭션 밖" 관례).
 * 다만 **웹 서버는 S2를 호출하지 않는다**(결정 D4 · §7 (iii) s2Gate 프로세스 싱글턴) — route가
 * `s2AuthorExists: async () => true`를 주입해 실제로는 (ii) 점유 확인만 한다. 오입력 id는 다음 authors 잡
 * 수확이 404로 드러낸다(지표 null 유지 → 페이지 "재수확 대기"). logic·테스트는 주입형이라 실호출
 * deps를 넣으면 (i)가 그대로 산다.
 */
import { eq } from "drizzle-orm";
import { authorIdentityRevisions, authors, type IdentitySnapshot } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import {
  identitySnapshotOf, isS2AuthorId, loadAuthorIdentity, s2IdTakenByOther,
} from "../author-identity";
import { isUuid } from "@/lib/uuid";

export type SetS2Deps = {
  /** 사전 확인 (i) — S2에 그 저자가 실재하는가. 러너 VerifierDeps.s2AuthorExists(T3)와 같은 시그니처. */
  s2AuthorExists: (id: string) => Promise<boolean>;
};

export type SetS2Result =
  | { ok: true; s2AuthorId: string; revisionId: string }
  | { ok: false; status: 400 | 404 | 409; error: string ; message?: string }; // 404 = { error: "not_found", message }(감사 B6)

export async function setAuthorS2Id(
  db: Db, authorId: string, s2AuthorId: unknown, deps: SetS2Deps,
): Promise<SetS2Result> {
  if (!isUuid(authorId)) return { ok: false, status: 404, error: "not_found" }; // 경로 id 형식 오류 = 404(감사 A74 판정)
  if (!isS2AuthorId(s2AuthorId)) return { ok: false, status: 400, error: "s2AuthorId는 숫자 문자열이어야 합니다" };
  const row = await loadAuthorIdentity(db, authorId);
  if (row == null) return { ok: false, status: 404, error: "not_found", message: ENTITY_NOT_FOUND.author };
  if (row.s2AuthorId === s2AuthorId) return { ok: false, status: 400, error: "이미 같은 S2 id입니다" };

  // (i) 실재 — 네트워크는 트랜잭션 앞.
  if (!(await deps.s2AuthorExists(s2AuthorId))) {
    return { ok: false, status: 400, error: `S2에 없는 저자 id입니다: ${s2AuthorId}` };
  }
  // (ii) 미점유 — 점유 = 행 병합 상황(§5.2 이 사이클 밖).
  if (await s2IdTakenByOther(db, s2AuthorId, authorId)) {
    return {
      ok: false, status: 409,
      error: `다른 저자 행이 S2 id ${s2AuthorId}를 점유하고 있습니다 — 행 병합은 이 사이클 밖(스펙 §5.2)`,
    };
  }

  const before = identitySnapshotOf(row);
  // 옛 id 승계 + 후보가 자기 alias였으면 제거(현 id는 alias가 아니다 — §5.3 되돌리기 대칭과 같은 불변식).
  const s2IdAliases = [
    ...row.s2IdAliases.filter((a) => a !== s2AuthorId),
    ...(row.s2AuthorId != null && row.s2AuthorId !== s2AuthorId ? [row.s2AuthorId] : []),
  ];
  const after: IdentitySnapshot = { ...before, s2AuthorId, s2IdAliases: [...new Set(s2IdAliases)] };

  const revisionId = await db.transaction(async (tx) => {
    await tx
      .update(authors)
      .set({
        s2AuthorId,
        s2IdAliases: after.s2IdAliases,
        identityVerdict: "confirmed",
        identityCheckedAt: row.identityCheckedAt ?? new Date(),
        verifyAttempts: 0,
        // C 소유 컬럼 — null로만(재수확 예약: authors 잡 harvestAuthorProfiles의 author_fetched_at IS NULL 술어).
        hIndex: null, paperCount: null, citationCount: null, authorFetchedAt: null,
        s2Affiliations: [], s2Homepage: null,
        profileSnapshot: null, profileSnapshotAtRefresh: null,
      })
      .where(eq(authors.id, authorId));
    const [rev] = await tx
      .insert(authorIdentityRevisions)
      .values({
        authorId, action: "correct", verdict: "confirmed", before, after,
        reason: "사용자 S2 id 지정", evidence: { candidate: s2AuthorId, source: "user" }, actor: "user",
      })
      .returning({ id: authorIdentityRevisions.id });
    return rev.id;
  });
  return { ok: true, s2AuthorId, revisionId };
}
