/**
 * 저자 "지금 소속" 카드의 클라 래퍼(저자 스펙 §16.4) — 직렬화를 타입이 있는 자리에 가둔다(author-client.ts와 같은 관례 · fetch는 apiCall 한 벌).
 * 엔드포인트 POST /api/authors/[id]/affiliation. "다시 찾기"는 갱신 요청(entity-refresh-client requestEntityRefresh)이라 여기 없다.
 * DB를 import하지 않는다(클라 번들).
 */
import { apiCall, type EntityApiResult } from "@/app/api-call";

/** 출처 넣기 — 서버가 그 페이지를 받아 문장을 확인한 뒤에만 적는다(못 찾으면 422 — error가 사유를 말한다). */
export function sourceAuthorAffiliation(
  authorId: string, input: { name: string; url: string; quote: string },
): Promise<EntityApiResult<{ ok: true; revisionId: string; currentAffiliation: string | null }>> {
  return apiCall(`/api/authors/${authorId}/affiliation`, "POST", { action: "source", ...input });
}

/** 모름으로 두기(undo = 그 표지 걷기). */
export function leaveAuthorAffiliationUnknown(authorId: string, undo = false): Promise<EntityApiResult<{ ok: true; revisionId: string }>> {
  return apiCall(`/api/authors/${authorId}/affiliation`, "POST", undo ? { action: "unknown", undo: true } : { action: "unknown" });
}
