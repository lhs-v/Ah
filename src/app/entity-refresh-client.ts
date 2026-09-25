/**
 * 엔티티 API 클라 래퍼 공용층 — 직렬화를 타입이 있는 자리에 가둔다(author-client.ts 머리주석 계승).
 * 반환은 throw가 아니라 { ok:false, error }(버튼 옆 인라인 문구). DB를 import하지 않는다(클라 번들).
 */
import type { RefreshKind } from "@/app/entity-refresh-state";

export type EntityApiResult<T> = { ok: true; data: T } | { ok: false; error: string };
/** 저자·기관 refresh·reverify 응답의 ok 형상 — warning은 그 검증 잡을 받을 공급자가 없을 때만(한도 정지 — 폴백까지) 온다(키 자체가 없다). */
export type RunNowOk = { ok: true; warning?: string };

const JSON_HEADERS = { "Content-Type": "application/json" };

// GET은 audit A30 — 비-200 {error}를 데이터로 삼키던 로더(계보 카드·인용 검토·출처 확정)가 이 판정을 공유한다.
export async function apiCall<T>(url: string, method: "GET" | "POST" | "DELETE" | "PATCH", body?: Record<string, unknown>): Promise<EntityApiResult<T>> {
  try {
    const res = await fetch(url, { method, headers: JSON_HEADERS, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) return { ok: false, error: data.error ?? `요청 실패 (HTTP ${res.status})` };
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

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
