/**
 * 엔티티 갱신 API 클라 래퍼 — refresh 경로 표와 요청·취소. fetch·반환 형상은 공용 헬퍼 @/app/api-call(감사 A80 — apiCall이
 * 여기 살다가 옮겨 갔다). DB를 import하지 않는다(클라 번들).
 */
import type { RefreshKind } from "@/app/entity-refresh-state";
import { apiCall, type EntityApiResult } from "@/app/api-call";
/** 저자·기관 refresh·reverify 응답의 ok 형상 — warning은 그 검증 잡을 받을 공급자가 없을 때만(한도 정지 — 폴백까지) 온다(키 자체가 없다). */
export type RunNowOk = { ok: true; warning?: string };

/** kind → refresh 엔드포인트. 경로 조립을 소비처마다 복제하지 않는다(ENTITY_PAGE_HREF와 같은 판단). */
const REFRESH_PATH: Record<RefreshKind, (id: string) => string> = {
  author: (id) => `/api/authors/${id}/refresh`,
  institution: (id) => `/api/institutions/${id}/refresh`,
};
export function requestEntityRefresh(kind: RefreshKind, id: string): Promise<EntityApiResult<RunNowOk>> {
  return apiCall<RunNowOk>(REFRESH_PATH[kind](id), "POST");
}
export function cancelEntityRefresh(kind: RefreshKind, id: string): Promise<EntityApiResult<{ ok: true }>> {
  return apiCall(REFRESH_PATH[kind](id), "DELETE");
}
