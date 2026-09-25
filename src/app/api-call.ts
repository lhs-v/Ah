/**
 * 클라 fetch 헬퍼 한 벌(감사 A80) — entity-refresh-client.ts에 있던 apiCall을 옮겨 왔다. 직렬화를 타입이 있는 자리에
 * 가두는 이 리포의 클라 래퍼 관례(author-client·institution-client·anchor-ui·entity-sections-client)가 모두 이것을 쓴다.
 *
 * - GET·POST·PATCH·DELETE. body가 있으면 JSON으로 싣는다.
 * - 반환은 throw가 아니라 `{ ok:false, error }`(버튼 옆 인라인 문구). 비-200이면 본문 `{error}`를, 없으면
 *   `${failLabel} (HTTP n)`을 준다 — 비-200 본문을 데이터로 삼키지 않는다(audit A30). 빈 본문(204)은 `{}`로 읽는다.
 * - opts.cache: fetch cache 모드(앵커 범례 상태 GET의 "no-store" — 전엔 이 옵션이 없어 anchor-ui가 fetch를 따로 썼다).
 *
 * DB·서버 모듈을 import하지 않는다(클라 번들 — 순수 모듈).
 */
export type EntityApiResult<T> = { ok: true; data: T } | { ok: false; error: string };
export type ApiMethod = "GET" | "POST" | "DELETE" | "PATCH";
export type ApiCallOptions = { cache?: RequestCache; failLabel?: string };

const JSON_HEADERS = { "Content-Type": "application/json" };

export async function apiCall<T>(url: string, method: ApiMethod, body?: Record<string, unknown>, opts: ApiCallOptions = {}): Promise<EntityApiResult<T>> {
  try {
    const init: RequestInit = { method, headers: JSON_HEADERS, body: body === undefined ? undefined : JSON.stringify(body) };
    if (opts.cache !== undefined) init.cache = opts.cache;
    const res = await fetch(url, init);
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) return { ok: false, error: data.error ?? `${opts.failLabel ?? "요청 실패"} (HTTP ${res.status})` };
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
