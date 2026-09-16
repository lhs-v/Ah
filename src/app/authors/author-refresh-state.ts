// 프로필 갱신 상태기(스펙 §7 — force-dynamic 재조회 기준) — DB·react 미의존 순수 판정.
// 우선순위: failed > running > requested > done > idle. 재료는 authorDetail(lens-queries)이 읽어 내려준다:
//   running = job_runs 'notes' finishedAt null ∧ startedAt > profile_refresh_requested_at(러너가 요청 뒤에 떠서 아직 미완)
//   done    = latestLlmReview(kind author) — no_change 포함 최신 1행(T6 로더)
// "즉시 실행"은 없다 — 웹은 플래그만 세우고(F-2 관례) 다음 러너 회차가 처리한다(RUNNER_TIMING_NOTE).
// ambiguous는 **모든 상태보다 앞서** 닫는다: 정체성이 미확정이면 프로필 갱신 회차가 의심스러운 정체성으로
// definition·links를 쓰게 된다(§5.1 usage 전용 계약). 탈출구는 S2 id 지정·재검증이다(§5.2).

import type { IdentityVerdict } from "@/app/authors/author-labels";

export type AuthorRefreshInput = {
  identityCheckedAt: Date | null;
  /** 정체성 판정 — ambiguous면 갱신 경로가 통째로 닫힌다(§5.1/§5.2 · API 409와 한 쌍). */
  identityVerdict: IdentityVerdict | null;
  profileRefreshRequestedAt: Date | null;
  verifyAttempts: number;
  runnerActiveSinceRequest: boolean;
  latestReview: { createdAt: Date; action: string; reason: string | null } | null;
  policyVerifyLimit: number;
};

export type AuthorRefreshState =
  | { state: "idle"; text: string; canRequest: boolean }
  | { state: "requested"; text: string; requestedAt: Date; warning: string | null }
  | { state: "running"; text: string }
  | { state: "failed"; text: string }
  | { state: "done"; text: string; reason: string | null; canRequest: true };

/** API warning과 같은 문구(T6 requestProfileRefresh 응답 — 두 곳이 같은 말을 한다). */
export const BUDGET_ZERO_WARNING = "검증 예산 0 — /status에서 올려야 실행됩니다";
/** 스펙 §7 지연·소실 창의 정직한 표기 — consumeRunNow가 가드보다 앞이라 실행 중 요청은 다음 창으로 밀린다. */
export const RUNNER_TIMING_NOTE = "다음 러너 회차(최대 60분 · 러너 실행 중이면 다음 시간 창)에 처리됩니다";
/** ambiguous 차단 문구 — API 409(refresh/logic.ts AMBIGUOUS_BLOCKED_ERROR)와 같은 탈출구를 가리킨다. */
export const AMBIGUOUS_BLOCKED_TEXT = "정체성 미확정 — 갱신 불가(S2 id 지정 또는 재검증 먼저)";

export function authorRefreshState(i: AuthorRefreshInput, fmt: (d: Date) => string): AuthorRefreshState {
  if (i.identityVerdict === "ambiguous") return { state: "idle", text: AMBIGUOUS_BLOCKED_TEXT, canRequest: false };
  const requested = i.profileRefreshRequestedAt;
  if (requested != null && i.verifyAttempts >= 3) return { state: "failed", text: "3회 실패 — 다시 요청" };
  if (requested != null && i.runnerActiveSinceRequest) return { state: "running", text: "실행 중" };
  if (requested != null) {
    return {
      state: "requested", text: `갱신 요청됨 ${fmt(requested)} · 대기`, requestedAt: requested,
      warning: i.policyVerifyLimit <= 0 ? BUDGET_ZERO_WARNING : null,
    };
  }
  if (i.latestReview != null) {
    const r = i.latestReview;
    if (r.action === "no_change") return { state: "done", text: `변화 없음 · ${fmt(r.createdAt)}`, reason: null, canRequest: true };
    return { state: "done", text: `마지막 프로필 갱신 ${fmt(r.createdAt)}`, reason: r.reason, canRequest: true };
  }
  if (i.identityCheckedAt == null) return { state: "idle", text: "아직 프로필 없음 · 최초 검증 대기", canRequest: false };
  return { state: "idle", text: "아직 프로필 없음", canRequest: true };
}
