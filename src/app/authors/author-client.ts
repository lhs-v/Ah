/**
 * 저자 API 4종(+취소)의 클라 래퍼 — **직렬화를 타입이 있는 자리에 가둔다**(entity-sections-client.ts·
 * entity-refresh-client.ts와 같은 관례). 컴포넌트가 fetch·JSON.stringify를 직접 쓰지 않는다.
 * 반환은 throw가 아니라 { ok:false, error } — 버튼 옆 인라인 문구로 보여야 해서(래퍼 계약).
 * DB를 import하지 않는다(클라 번들). 엔드포인트는 T6 `src/app/api/authors/[id]/{refresh,identity,identity-revert,reverify}`.
 * 기관 사이클 T6: fetch·헤더·refresh 경로는 공용층(entity-refresh-client.ts)에 승격했고 여기는 저자 URL·본문만 맡는다.
 */
import { apiCall, cancelEntityRefresh, requestEntityRefresh, type EntityApiResult, type RunNowOk } from "@/app/entity-refresh-client";

export type AuthorClientResult<T> = EntityApiResult<T>;
export type { RunNowOk };

/** 프로필 갱신 요청(§7) — 플래그 + 잡 수동 요청(verify.author). 본문 없음. */
export function requestAuthorRefresh(authorId: string) { return requestEntityRefresh("author", authorId); }
/** 요청 취소(§7 requested 상태의 "요청 취소" = profile_refresh_requested_at null). DELETE 같은 경로. */
export function cancelAuthorRefresh(authorId: string) { return cancelEntityRefresh("author", authorId); }
/** 수동 S2 id 지정(§5.3) — { action:"setS2", s2AuthorId }. */
export function setAuthorS2Id(authorId: string, s2AuthorId: string): Promise<AuthorClientResult<{ ok: true }>> {
  return apiCall(`/api/authors/${authorId}/identity`, "POST", { action: "setS2", s2AuthorId });
}
/** 원장 행 단위 되돌리기(§5.3) — { revisionId }. */
export function revertAuthorIdentity(authorId: string, revisionId: string): Promise<AuthorClientResult<{ ok: true }>> {
  return apiCall(`/api/authors/${authorId}/identity-revert`, "POST", { revisionId });
}
/** 정체성 재검증(§5.3) — identity_checked_at null + 잡 수동 요청(verify.author). 응답은 refresh와 같은 RunNowOk. */
export function reverifyAuthor(authorId: string): Promise<AuthorClientResult<RunNowOk>> {
  return apiCall<RunNowOk>(`/api/authors/${authorId}/reverify`, "POST");
}
