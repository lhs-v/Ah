// 프로필 갱신 상태기(저자 스펙 §7 · 기관 스펙 §8) — DB·react 미의존 순수 판정, **kind 매개변수화**.
// 우선순위: 차단(kind별) > failed > running > requested > done > idle. 재료는 각 kind의 detail 쿼리가 읽어 내려준다:
//   running = job_runs "notes" finishedAt null ∧ startedAt > profile_refresh_requested_at
//   done    = latestLlmReview(kind) — no_change 포함 최신 1행
// "즉시 실행"은 없다 — 웹은 플래그만 세우고(F-2 관례) 다음 러너 회차가 처리한다(RUNNER_TIMING_NOTE).
// 차단은 **모든 상태보다 앞선다**: 저자는 정체성 ambiguous(의심스러운 정체성으로 definition·links를 쓰게 된다),
// 기관은 흡수됨(merged_into — 갱신해야 할 정본은 흡수처다). 두 갈래 다 API 409와 한 쌍이고, 탈출구를 문구가 말한다.
// kind가 늘면 Record<RefreshKind, …> 표가 tsc에서 깨진다(entity-kind-ui.ts 전수성 규율 동형).

import type { IdentityVerdict } from "@/app/authors/author-labels";

export type RefreshKind = "author" | "institution";

export type EntityRefreshInput = {
  kind: RefreshKind;
  /** 최초 수렴 마커 — 저자 identity_checked_at · 기관 profile_checked_at. null이면 최초 검증 대기. */
  checkedAt: Date | null;
  /** 저자 전용 — 기관엔 정체성 축이 없다(스펙 §8: 차단 조건이 kind마다 다르다). */
  identityVerdict?: IdentityVerdict | null;
  /** 기관 전용 — merged_into_id not null. */
  mergedInto?: boolean;
  profileRefreshRequestedAt: Date | null;
  verifyAttempts: number;
  runnerActiveSinceRequest: boolean;
  latestReview: { createdAt: Date; action: string; reason: string | null } | null;
  policyVerifyLimit: number;
};

export type EntityRefreshState =
  | { state: "idle"; text: string; canRequest: boolean }
  | { state: "requested"; text: string; requestedAt: Date; warning: string | null }
  | { state: "running"; text: string }
  | { state: "failed"; text: string }
  | { state: "done"; text: string; reason: string | null; canRequest: true };

/** API warning과 같은 문구(저자 requestProfileRefresh · 기관 T5 requestInstitutionRefresh — 두 곳이 같은 말을 한다). */
export const BUDGET_ZERO_WARNING = "검증 예산 0 — /status에서 올려야 실행됩니다";
/** 스펙 §7 지연·소실 창의 정직한 표기 — consumeRunNow가 가드보다 앞이라 실행 중 요청은 다음 창으로 밀린다. */
export const RUNNER_TIMING_NOTE = "다음 러너 회차(최대 60분 · 러너 실행 중이면 다음 시간 창)에 처리됩니다";
/** 저자 차단 문구 — API 409(refresh/logic.ts AMBIGUOUS_BLOCKED_ERROR)와 같은 탈출구를 가리킨다. */
export const AMBIGUOUS_BLOCKED_TEXT = "정체성 미확정 — 갱신 불가(S2 id 지정 또는 재검증 먼저)";
/** 기관 차단 문구 — 흡수된 기관의 정본은 흡수처다(기관 스펙 §6 409 MERGED_BLOCKED_ERROR와 한 쌍). */
export const MERGED_BLOCKED_TEXT = "흡수된 기관 — 갱신 불가(흡수처에서 갱신)";
/** 최초 검증 전 idle 문구(두 kind 공용) — 버튼 안내문 노출이 이 문자열과 같은지로 갈린다. */
export const NO_PROFILE_PENDING_TEXT = "아직 프로필 없음 · 최초 검증 대기";
/** 기관 전용 — 최초 프로필이 상한까지 실패한 좌초 상태(§5.6 탈출구). "기다리면 된다"가 거짓이 되는 자리라
 *  NO_PROFILE_PENDING_TEXT보다 **앞서** 판정하고 버튼을 연다(POST refresh가 attempts를 0으로 되돌려
 *  initial 버킷이 다시 집게 한다 — API refresh/logic.ts의 checked null ∧ 소진 갈래와 한 쌍).
 *  저자는 이 갈래가 없다: 정체성 재검증(reverify)이 이미 탈출구다. */
export const INITIAL_PROFILE_FAILED_TEXT = "최초 프로필 3회 실패 — 다시 시도";
/** 최초 대기 안내문 — 차단 문구와 **다른 말**이라 겹치면 안 된다(버튼이 하나만 고른다). */
export const REFRESH_PENDING_HINT: Record<RefreshKind, string> = {
  author: "검증기가 정체성을 확인한 뒤 갱신할 수 있습니다",
  institution: "검증기가 최초 프로필을 쓴 뒤 갱신할 수 있습니다",
};

export function entityRefreshState(i: EntityRefreshInput, fmt: (d: Date) => string): EntityRefreshState {
  if (i.kind === "author" && i.identityVerdict === "ambiguous") return { state: "idle", text: AMBIGUOUS_BLOCKED_TEXT, canRequest: false };
  if (i.kind === "institution" && i.mergedInto === true) return { state: "idle", text: MERGED_BLOCKED_TEXT, canRequest: false };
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
  // 기관 좌초 탈출구(§5.6) — 최초 프로필 대기 문구보다 **앞**이다: 3회 실패면 기다려도 initial 버킷이
  // 다시 집지 않는다(술어가 attempts<3). D27 예외로 여기 3은 리터럴(이 모듈은 클라 번들 — schema 값 import 금지).
  if (i.kind === "institution" && i.checkedAt == null && i.verifyAttempts >= 3) {
    return { state: "idle", text: INITIAL_PROFILE_FAILED_TEXT, canRequest: true };
  }
  if (i.checkedAt == null) return { state: "idle", text: NO_PROFILE_PENDING_TEXT, canRequest: false };
  return { state: "idle", text: "아직 프로필 없음", canRequest: true };
}
