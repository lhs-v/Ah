/**
 * POST /api/authors/[id]/refresh 본체(저자 스펙 §7 — F-2 플래그 관례): 버튼은 **플래그 + runNowRequested**
 * 다. 웹은 claude -p·S2·HTTP 실측을 하지 않는다(§7 — claudeP 동기·note-run 동시 실행 가드·s2Gate
 * 싱글턴) — 실제 갱신은 다음 러너 틱의 저자 검증기 refresh 버킷(select 버킷 1)이 한다.
 *
 * 검증 순서: uuid(400) → 존재(404) → identity_checked_at NOT NULL(409 "최초 검증 대기" — refresh 가드
 * UPDATE 술어가 `identity_checked_at IS NOT NULL`이라 세워 봐야 러너가 못 집는다). 트랜잭션:
 * profile_refresh_requested_at = now · verify_attempts = 0(3회 실패 뒤 버튼이 리셋 — §4.7) ·
 * updatePolicy({ runNowRequested: true })(정책 API "true로만" 규칙 그대로 — O 소유 표 명시 예외).
 */
import { eq } from "drizzle-orm";
import { authors } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import { updatePolicy } from "@/notes/policy-store";
import { isUuid, loadAuthorIdentity, runNowResponse, type RunNowResponse } from "../author-identity";

export type RefreshResult =
  | RunNowResponse
  | { ok: false; status: 400 | 404 | 409; error: string };

export async function requestProfileRefresh(db: Db, authorId: string): Promise<RefreshResult> {
  if (!isUuid(authorId)) return { ok: false, status: 400, error: "id는 uuid 형식이어야 합니다" };
  const row = await loadAuthorIdentity(db, authorId);
  if (row == null) return { ok: false, status: 404, error: ENTITY_NOT_FOUND.author };
  if (row.identityCheckedAt == null) {
    return {
      ok: false, status: 409,
      error: "최초 검증 대기 — 정체성 검증(러너 저자 검증기 initial)이 끝난 뒤 갱신할 수 있습니다",
    };
  }
  // 플래그와 runNow가 한 트랜잭션: 플래그만 남으면 다음 정규 창까지 기다리고, runNow만 남으면 러너가
  // 깨어나도 대상 0건 게이트에 걸린다(§7 러너 문단) — 둘 다 "죽어 보이는 버튼"이다.
  const policy = await db.transaction(async (tx) => {
    await tx
      .update(authors)
      .set({ profileRefreshRequestedAt: new Date(), verifyAttempts: 0 })
      .where(eq(authors.id, authorId));
    return updatePolicy(tx, { runNowRequested: true });
  });
  return runNowResponse(policy);
}

export type CancelRefreshResult = { ok: true } | { ok: false; status: 400 | 404; error: string };

/**
 * 페이지 상태기 requested 단계의 "요청 취소"(§7) — 플래그만 내린다. runNowRequested는 **건드리지
 * 않는다**(웹은 false를 못 세운다 — 정책 API 규칙; 러너가 깨어나 대상 0건이면 그냥 끝난다).
 */
export async function cancelProfileRefresh(db: Db, authorId: string): Promise<CancelRefreshResult> {
  if (!isUuid(authorId)) return { ok: false, status: 400, error: "id는 uuid 형식이어야 합니다" };
  const updated = await db
    .update(authors)
    .set({ profileRefreshRequestedAt: null })
    .where(eq(authors.id, authorId))
    .returning({ id: authors.id });
  if (updated.length === 0) return { ok: false, status: 404, error: ENTITY_NOT_FOUND.author };
  return { ok: true };
}
