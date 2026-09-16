/**
 * 저자 API 4종(+취소)의 클라 래퍼 — **직렬화를 타입이 있는 자리에 가둔다**(entity-sections-client.ts·
 * notes/policy-client.ts 선례). 컴포넌트가 fetch·JSON.stringify를 직접 쓰지 않는다.
 * 반환은 throw가 아니라 { ok:false, error } — 버튼 옆 인라인 문구로 보여야 해서(래퍼 계약).
 * DB를 import하지 않는다(클라 번들). 엔드포인트는 T6 `src/app/api/authors/[id]/{refresh,identity,identity-revert,reverify}`.
 */
export type AuthorClientResult<T> = { ok: true; data: T } | { ok: false; error: string };
/**
 * T6 runNowResponse ok 형상 — refresh·reverify **둘 다** 이걸 돌려준다(author-identity.ts RunNowResponse).
 * warning은 정책 verifyLimitPerRun 0일 때만 온다(키 자체가 없다 — 화면이 `??`로 본다).
 */
export type RunNowOk = { ok: true; policyVerifyLimit: number; warning?: string };

const JSON_HEADERS = { "Content-Type": "application/json" };

async function call<T>(url: string, method: "POST" | "DELETE", body?: Record<string, unknown>): Promise<AuthorClientResult<T>> {
  try {
    const res = await fetch(url, { method, headers: JSON_HEADERS, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) return { ok: false, error: data.error ?? `요청 실패 (HTTP ${res.status})` };
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 프로필 갱신 요청(§7) — 플래그+runNowRequested. 본문 없음. */
export function requestAuthorRefresh(authorId: string): Promise<AuthorClientResult<RunNowOk>> {
  return call<RunNowOk>(`/api/authors/${authorId}/refresh`, "POST");
}
/** 요청 취소(§7 requested 상태의 "요청 취소" = profile_refresh_requested_at null). DELETE 같은 경로. */
export function cancelAuthorRefresh(authorId: string): Promise<AuthorClientResult<{ ok: true }>> {
  return call(`/api/authors/${authorId}/refresh`, "DELETE");
}
/** 수동 S2 id 지정(§5.3) — { action:'setS2', s2AuthorId }. */
export function setAuthorS2Id(authorId: string, s2AuthorId: string): Promise<AuthorClientResult<{ ok: true }>> {
  return call(`/api/authors/${authorId}/identity`, "POST", { action: "setS2", s2AuthorId });
}
/** 원장 행 단위 되돌리기(§5.3) — { revisionId }. */
export function revertAuthorIdentity(authorId: string, revisionId: string): Promise<AuthorClientResult<{ ok: true }>> {
  return call(`/api/authors/${authorId}/identity-revert`, "POST", { revisionId });
}
/** 정체성 재검증(§5.3) — identity_checked_at null + runNowRequested. 응답은 refresh와 같은 RunNowOk(예산 0 warning 포함). */
export function reverifyAuthor(authorId: string): Promise<AuthorClientResult<RunNowOk>> {
  return call<RunNowOk>(`/api/authors/${authorId}/reverify`, "POST");
}
