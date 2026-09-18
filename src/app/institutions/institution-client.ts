/** 기관 API 클라 래퍼(기관 스펙 §6) — 직렬화·경로 인코딩을 여기 가둔다(author-client.ts 동형). */
import { apiCall, cancelEntityRefresh, requestEntityRefresh, type EntityApiResult } from "@/app/entity-refresh-client";

export function requestInstitutionRefresh(id: string) { return requestEntityRefresh("institution", id); }
export function cancelInstitutionRefresh(id: string) { return cancelEntityRefresh("institution", id); }

/** raw → 경로 세그먼트: **인코드 한 겹**(D9). 서버는 디코드하지 않는다(Next가 params를 이미 풀어 준다 —
 *  한 번 더 풀면 "50% Institute" 같은 raw가 URIError로 500이 된다). 공백·/·%가 든 raw가 여기로 온다. */
const aliasPath = (raw: string) => `/api/institutions/aliases/${encodeURIComponent(raw)}`;

/** 재지정 — 기존 기관 또는 새 기관(이름·상위 slug). 서버가 원장 행·aliases·재구축까지 한 트랜잭션(§6). */
export function reassignAlias(
  raw: string,
  body: { institutionId: string } | { newInstitution: { name: string; parentSlug?: string | null } },
): Promise<EntityApiResult<{ ok: true }>> {
  return apiCall(aliasPath(raw), "PATCH", body);
}
/** 되돌리기 — 최신 원장 행만(§3.3 · D8 revert의 revert 금지는 서버 409, 화면은 canRevert로 먼저 닫는다). */
export function revertAlias(raw: string): Promise<EntityApiResult<{ ok: true }>> {
  return apiCall(`${aliasPath(raw)}/revert`, "POST");
}
/** 재시도 — source='pending'·attempts 0으로 되돌려 다음 승격 회차에 다시 묻는다(§6). */
export function repromoteAliases(raws: string[]): Promise<EntityApiResult<{ ok: true; count: number }>> {
  return apiCall(`/api/institutions/aliases/repromote`, "POST", { raws });
}
