// 저자 프로필 갱신 상태기 — **일반형(entity-refresh-state.ts)의 저자 어댑터**(기관 사이클 T6 승격).
// 판정 본문은 일반형 한 곳이고 여기는 저자 필드명(identity_checked_at)만 맞춘다. 이 파일의 export 이름·형상은
// 승격 전과 같다 — tests/home/author-refresh-state.test.ts·author-refresh-button-render.test.tsx가 무변으로 돈다.
import type { IdentityVerdict } from "@/app/authors/author-labels";
import { entityRefreshState, type EntityRefreshInput, type EntityRefreshState } from "@/app/entity-refresh-state";

export { AMBIGUOUS_BLOCKED_TEXT, BUDGET_ZERO_WARNING, RUNNER_TIMING_NOTE } from "@/app/entity-refresh-state";

export type AuthorRefreshState = EntityRefreshState;
export type AuthorRefreshInput =
  Omit<EntityRefreshInput, "kind" | "checkedAt" | "mergedInto" | "identityVerdict">
  & { identityCheckedAt: Date | null; identityVerdict: IdentityVerdict | null };

export function authorRefreshState(i: AuthorRefreshInput, fmt: (d: Date) => string): AuthorRefreshState {
  return entityRefreshState({
    kind: "author", checkedAt: i.identityCheckedAt, identityVerdict: i.identityVerdict,
    profileRefreshRequestedAt: i.profileRefreshRequestedAt, verifyAttempts: i.verifyAttempts,
    runnerActiveSinceRequest: i.runnerActiveSinceRequest, latestReview: i.latestReview,
    policyVerifyLimit: i.policyVerifyLimit,
  }, fmt);
}
