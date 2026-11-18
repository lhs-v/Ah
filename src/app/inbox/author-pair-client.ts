/**
 * "이 두 저자는 같은 사람인가?" 카드의 클라 래퍼(저자 스펙 §17.4) — 엔드포인트 POST /api/authors/merge(apiCall 한 벌). DB를 import하지 않는다(클라 번들).
 */
import { apiCall, type EntityApiResult } from "@/app/api-call";

const URL_ = "/api/authors/merge";

/** 같은 사람 — 합치기(합쳐질 저자 → 남을 저자). */
export function mergeAuthorPair(canonicalId: string, absorbedId: string): Promise<EntityApiResult<{ ok: true; relationId: string }>> {
  return apiCall(URL_, "POST", { action: "merge", canonicalId, absorbedId });
}
/** 합치기 되돌리기. */
export function undoAuthorPairMerge(relationId: string): Promise<EntityApiResult<{ ok: true; undone: true }>> {
  return apiCall(URL_, "POST", { action: "undo_merge", relationId });
}
/** 다른 사람. */
export function markAuthorPairDistinct(a: string, b: string): Promise<EntityApiResult<{ ok: true; relationId: string }>> {
  return apiCall(URL_, "POST", { action: "distinct", a, b });
}
/** "다른 사람" 판단 걷기. */
export function undoAuthorPairDistinct(relationId: string): Promise<EntityApiResult<{ ok: true; undone: true }>> {
  return apiCall(URL_, "POST", { action: "undo_distinct", relationId });
}
