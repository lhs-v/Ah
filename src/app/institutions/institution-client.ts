/** 기관 API 클라 래퍼(기관 스펙 §6) — 직렬화·경로 인코딩을 여기 가둔다(author-client.ts 동형). */
// 갱신 요청·취소 래퍼는 여기 없다: EntityRefreshButton이 kind를 들고 `@/app/entity-refresh-client`의
// requestEntityRefresh/cancelEntityRefresh를 직접 부른다(기관 전용 래퍼는 소비자 0이었다).
import { apiCall, type EntityApiResult } from "@/app/api-call";

/** raw → 경로 세그먼트: **인코드 한 겹**(D9). 서버는 디코드하지 않는다(Next가 params를 이미 풀어 준다 —
 *  한 번 더 풀면 "50% Institute" 같은 raw가 URIError로 500이 된다). 공백·/·%가 든 raw가 여기로 온다. */
const aliasPath = (raw: string) => `/api/institutions/aliases/${encodeURIComponent(raw)}`;

/** 재지정 — 기존 기관 또는 새 기관(이름·상위 slug), institutionId: null은 "기관 아님". 서버가 원장 행·aliases·재구축까지
 *  한 트랜잭션(§6). */
export type ReassignAliasBody =
  | { institutionId: string | null }
  | { newInstitution: { name: string; parentSlug?: string | null } };
export function reassignAlias(raw: string, body: ReassignAliasBody): Promise<EntityApiResult<{ ok: true; revisionId: string }>> {
  return apiCall(aliasPath(raw), "PATCH", body);
}
/** 되돌리기 — 최신 원장 행만(§3.3 · D8 revert의 revert 금지는 서버 409, 화면은 canRevert로 먼저 닫는다).
 *  revisionId(선택 — 인박스 카드가 PATCH 응답의 원장 행 id를 싣는다): 그 행이 더 이상 최신이 아니면 서버가 409("그 뒤에 다른
 *  결정이 있습니다") — "그 결정"만 무른다. 없으면(기관 페이지 표) 지금처럼 최신 행. */
export function revertAlias(raw: string, revisionId?: string): Promise<EntityApiResult<{ ok: true }>> {
  return apiCall(`${aliasPath(raw)}/revert`, "POST", revisionId ? { revisionId } : undefined);
}
/** 재시도 — source='pending'·attempts 0으로 되돌려 다음 승격 회차에 다시 묻는다(§6). */
export function repromoteAliases(raws: string[]): Promise<EntityApiResult<{ ok: true; count: number }>> {
  return apiCall(`/api/institutions/aliases/repromote`, "POST", { raws });
}
