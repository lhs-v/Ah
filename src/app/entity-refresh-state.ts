// 프로필 갱신 상태기(저자 스펙 §7 · 기관 스펙 §8) — DB·react 미의존 순수 판정, **kind 매개변수화**.
// 우선순위: 차단(kind별) > failed > running > requested > done > idle. 재료는 각 kind의 detail 쿼리가 읽어 내려준다:
//   running = job_runs "verify.<kind>" 열린 행(finishedAt null = 단위 진행 중 — 판정 R38; 버킷 행이라 요청 시각과 비교하지 않는다)
//   done    = latestLlmReview(kind) — no_change 포함 최신 1행
// 웹은 플래그 + 잡 수동 요청(verify.<kind>)만 세우고 상주 러너가 다음 단위로 처리한다(RUNNER_TIMING_NOTE — F-2 관례: 갱신·검증 경로는 웹이 LLM을 안 부른다 — qa 질문·해설만 예외).
// 차단은 **모든 상태보다 앞선다**: 저자는 정체성 ambiguous(의심스러운 정체성으로 definition·links를 쓰게 된다) — API 409와
// 한 쌍이고, 탈출구를 문구가 말한다. 기관의 흡수됨 차단은 화면에 없다 — 흡수된 기관 페이지는 흡수처로 redirect한다(10-04).
// API 쪽 흡수 409(refresh/logic.ts MERGED_BLOCKED_ERROR)는 그대로 남는다(화면 밖 호출 방어).
// kind가 늘면 Record<RefreshKind, …> 표가 tsc에서 깨진다(entity-kind-ui.ts 전수성 규율 동형).

import type { IdentityVerdict } from "@/app/authors/author-labels";

export type RefreshKind = "author" | "institution";

export type EntityRefreshInput = {
  kind: RefreshKind;
  /** 최초 수렴 마커 — 저자 identity_checked_at · 기관 profile_checked_at. null이면 최초 검증 대기. */
  checkedAt: Date | null;
  /** 저자 전용 — 기관엔 정체성 축이 없다(스펙 §8: 차단 조건이 kind마다 다르다). */
  identityVerdict?: IdentityVerdict | null;
  profileRefreshRequestedAt: Date | null;
  verifyAttempts: number;
  runnerActiveSinceRequest: boolean;
  latestReview: { createdAt: Date; action: string; reason: string | null } | null;
  /** 이 kind 검증 잡(verify.<kind>)을 받을 공급자가 없는가(한도 정지 — 폴백까지) — 수동 요청을 못 돌게 하는 유일한 사정. 페이지가 Task 8 providerPausedFor(db, "verify.<kind>") != null로 채운다(데몬 판정과 같은 scheduler blockingProvider — 잡의 공급자와 그 잡이 부르는 종류의 공급자를 함께 본다 · R22·R33). */
  providerPaused: boolean;
};

export type EntityRefreshState =
  | { state: "idle"; text: string; canRequest: boolean }
  | { state: "requested"; text: string; requestedAt: Date; warning: string | null }
  | { state: "running"; text: string }
  | { state: "failed"; text: string }
  | { state: "done"; text: string; reason: string | null; canRequest: true };

/** 요청은 섰지만 그 잡을 받을 공급자가 없다(주 공급자 한도 정지 — 폴백까지) — 재개 시각(자동)이나 [재개](수동) 뒤에
 *  돈다. API warning의 정본(author-identity.ts가 재수출 — 버튼 옆 문구와 요청 직후 문구가 같은 말을 한다). */
export const PROVIDER_PAUSED_WARNING = "LLM 공급자 한도로 정지 중 — 재개되면 실행됩니다(/status/jobs)";
/** 수동 요청은 켜짐·창·시간당 상한을 무시하고 1단위로 돈다(pickNextJob) — 기다림은 진행 중인 1단위와 러너 부재뿐이다. */
export const RUNNER_TIMING_NOTE = "러너가 지금 하던 1건을 마치는 대로 처리합니다(러너가 꺼져 있으면 다음 기동 때)";
/** 쉬운 말 판(기관 페이지 `▸ 관리` — 기관 스펙 §17.1 규칙 3: 러너·잡 같은 내부 말을 화면에 쓰지 않는다). 저자 페이지는 2단계에서 옮긴다. */
export const PLAIN_TIMING_NOTE = "자동 처리가 지금 하던 1건을 마치는 대로 처리합니다(자동 처리가 꺼져 있으면 다음에 켜질 때)";
export const PLAIN_PAUSED_WARNING = "자동 처리에 쓰는 언어 모델의 사용 한도로 멈춰 있습니다 — 다시 열리면 처리합니다";
/** 저자 차단 문구 — API 409(refresh/logic.ts AMBIGUOUS_BLOCKED_ERROR)와 같은 탈출구를 가리킨다. */
export const AMBIGUOUS_BLOCKED_TEXT = "누구인지 확인 전이라 갱신할 수 없습니다 — 먼저 이 프로필로 확정하거나, Semantic Scholar 아이디를 지정하거나, 다시 확인하세요";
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
  const requested = i.profileRefreshRequestedAt;
  if (requested != null && i.verifyAttempts >= 3) return { state: "failed", text: "3회 실패 — 다시 요청" };
  if (requested != null && i.runnerActiveSinceRequest) return { state: "running", text: "실행 중" };
  if (requested != null) {
    return {
      state: "requested", text: `갱신 요청됨 ${fmt(requested)} · 대기`, requestedAt: requested,
      warning: i.providerPaused ? PROVIDER_PAUSED_WARNING : null,
    };
  }
  if (i.latestReview != null) {
    const r = i.latestReview;
    if (r.action === "no_change") return { state: "done", text: `변화 없음 · ${fmt(r.createdAt)}`, reason: null, canRequest: true };
    // 처음 쓰는 칸에 쓸 자료를 찾지 못했다는 답(2026-12-02 — "바꿀 것 없음"과 다른 말). 찾아본 것은 이력 reason에 남는다.
    if (r.action === "not_found") return { state: "done", text: `쓸 자료를 찾지 못함 · ${fmt(r.createdAt)}`, reason: r.reason, canRequest: true };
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
