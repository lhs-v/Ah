/**
 * 클라 fetch 헬퍼 한 벌(감사 A80) — entity-refresh-client.ts에 있던 apiCall을 옮겨 왔다. 직렬화를 타입이 있는 자리에
 * 가두는 이 리포의 클라 래퍼 관례(author-client·institution-client·anchor-ui·entity-sections-client)가 모두 이것을 쓴다.
 * 감사 B6(이월 4)부터 src/app의 .tsx는 fetch를 직접 부르지 않는다 — 전부 이 함수를 거친다(tests/home/api-call.test.ts 스캔).
 *
 * - GET·POST·PATCH·DELETE. body가 객체면 JSON으로, FormData면 그대로(Content-Type은 브라우저가 경계값과 함께 정한다) 싣는다.
 * - 반환은 throw가 아니라 `{ ok:false, error }`(버튼 옆 인라인 문구). 비-200이면 본문 `{error}`를, 없으면
 *   `${failLabel} (HTTP n)`을 준다 — 비-200 본문을 데이터로 삼키지 않는다(audit A30). 빈 본문(204)은 `{}`로 읽는다.
 * - status: 성공·실패 모두 HTTP 상태를 싣는다(202 "받았다"·404 "이미 없음"을 가르는 화면). **0 = fetch가 던졌다**
 *   (네트워크 끊김·abort) — "보내지 못했습니다" 류 문구를 서버 거절과 가르는 자리다.
 * - 실패의 data: 비-200 본문 그대로(수집 400 `{result:"not_collectable"}`처럼 실패 본문이 도메인 값을 싣는 경로). 던졌으면 null.
 * - opts.cache: fetch cache 모드(앵커 범례 상태 GET의 "no-store"). opts.signal: AbortController 신호(늦은 응답 버리기).
 *
 * DB·서버 모듈을 import하지 않는다(클라 번들 — 순수 모듈. api-error-text도 import 0).
 */
import { apiErrorText } from "./api-error-text";

export type ApiOk<T> = { ok: true; data: T; status: number };
export type ApiFail = { ok: false; error: string; status: number; data: unknown };
export type EntityApiResult<T> = ApiOk<T> | ApiFail;
export type ApiMethod = "GET" | "POST" | "DELETE" | "PATCH";
export type ApiCallOptions = { cache?: RequestCache; failLabel?: string; signal?: AbortSignal };

const JSON_HEADERS = { "Content-Type": "application/json" };

/** 질의 검색 지연(ms) — 타이핑마다 요청하지 않게. ⌘K 저자 검색(command-palette)과 /anchors 후보 검색이 같은 값을 쓴다. */
export const SEARCH_DELAY = 150;

/** 실패 본문의 화면 문구(없으면 null) — 코드(`not_found` 등)는 api-error-text 표로 풀린다(감사 B6 이월 5).
 *  호출자가 제 옛 폴백 문구("업로드 실패" 등)를 그대로 붙일 때 쓴다. */
export function serverError(r: ApiFail): string | null {
  return apiErrorText(r.data);
}

/** 실패 본문의 날 코드(`error` 문자열, 없으면 null) — 코드로 제 문구를 고르는 화면(앵커 범례)이 쓴다. */
export function serverCode(r: ApiFail): string | null {
  const e = (r.data as { error?: unknown } | null)?.error;
  return typeof e === "string" && e !== "" ? e : null;
}

export async function apiCall<T>(
  url: string, method: ApiMethod, body?: Record<string, unknown> | FormData, opts: ApiCallOptions = {},
): Promise<EntityApiResult<T>> {
  try {
    const init: RequestInit = body instanceof FormData
      ? { method, body }
      : { method, headers: JSON_HEADERS, body: body === undefined ? undefined : JSON.stringify(body) };
    if (opts.cache !== undefined) init.cache = opts.cache;
    if (opts.signal !== undefined) init.signal = opts.signal;
    const res = await fetch(url, init);
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) {
      const fail: ApiFail = { ok: false, error: "", status: res.status, data };
      return { ...fail, error: serverError(fail) ?? `${opts.failLabel ?? "요청 실패"} (HTTP ${res.status})` };
    }
    return { ok: true, data, status: res.status };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e), status: 0, data: null };
  }
}
