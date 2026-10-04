/**
 * 저자 API 4종(+취소·확인)의 클라 래퍼 — **직렬화를 타입이 있는 자리에 가둔다**(entity-sections-client.ts·
 * entity-refresh-client.ts와 같은 관례). 컴포넌트가 fetch·JSON.stringify를 직접 쓰지 않는다.
 * 반환은 throw가 아니라 { ok:false, error } — 버튼 옆 인라인 문구로 보여야 해서(래퍼 계약).
 * DB를 import하지 않는다(클라 번들). 엔드포인트는 T6 `src/app/api/authors/[id]/{refresh,identity,identity-revert,reverify}`.
 * 기관 사이클 T6: fetch·헤더·refresh 경로는 공용층(entity-refresh-client.ts)에 승격했고 여기는 저자 URL·본문만 맡는다.
 */
import { apiCall, type EntityApiResult } from "@/app/api-call";
import type { RunNowOk } from "@/app/entity-refresh-client";

export type AuthorClientResult<T> = EntityApiResult<T>;
export type { RunNowOk };

// (구 requestAuthorRefresh·cancelAuthorRefresh는 09-25 감사 B1에서 제거 — 갱신 버튼이 공용층 requestEntityRefresh·
//  cancelEntityRefresh(entity-refresh-client.ts)를 직접 부른다.)
/** 수동 S2 id 지정(§5.3) — { action:"setS2", s2AuthorId }. */
export function setAuthorS2Id(authorId: string, s2AuthorId: string): Promise<AuthorClientResult<{ ok: true }>> {
  return apiCall(`/api/authors/${authorId}/identity`, "POST", { action: "setS2", s2AuthorId });
}
/** 모호 판정 저자의 지금 S2 프로필이 맞다(인박스 스펙 §2 author 1번 행동 · 저자 페이지 정체성 블록) — { action:"confirm" }.
 *  warning = 검증기 잡을 받을 공급자가 없을 때만(refresh·reverify와 같은 RunNowOk 꼴). */
export function confirmAuthorIdentity(authorId: string): Promise<AuthorClientResult<RunNowOk & { revisionId: string }>> {
  return apiCall(`/api/authors/${authorId}/identity`, "POST", { action: "confirm" });
}
/** 원장 행 단위 되돌리기(§5.3) — { revisionId }. */
export function revertAuthorIdentity(authorId: string, revisionId: string): Promise<AuthorClientResult<{ ok: true }>> {
  return apiCall(`/api/authors/${authorId}/identity-revert`, "POST", { revisionId });
}
/** 정체성 재검증(§5.3) — identity_checked_at null + 잡 수동 요청(verify.author). 응답은 refresh와 같은 RunNowOk. */
export function reverifyAuthor(authorId: string): Promise<AuthorClientResult<RunNowOk>> {
  return apiCall<RunNowOk>(`/api/authors/${authorId}/reverify`, "POST");
}
