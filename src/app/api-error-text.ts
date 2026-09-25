/**
 * 오류 응답 계약 한 벌(감사 B6 이월 5) — 라우트는 `{ error: "<code>", message? }`로 답한다. 코드는 기계가 가르는 값,
 * message는 그 경로가 줄 수 있는 더 구체적인 사람 말("논문 없음"·"개념 없음")이다. 화면 문구는 이 표가 만든다:
 * 표에 있는 코드면 message(있으면) → 표 문구, 표 밖 문자열(400 형식 문구 등 옛 한국어 본문)은 그대로.
 * apiCall(@/app/api-call)의 error가 이것을 거친다 — 화면마다 코드를 풀지 않는다.
 *
 * 순수 모듈 — import 0(클라·서버 공용).
 */
export const API_ERROR_TEXT: Readonly<Record<string, string>> = {
  not_found: "대상을 찾지 못했습니다",
};

/** 응답 본문 → 화면 문구. 본문에 문자열 error가 없으면 null(호출자가 제 폴백을 쓴다). */
export function apiErrorText(body: unknown): string | null {
  const b = body as { error?: unknown; message?: unknown } | null;
  const code = b?.error;
  if (typeof code !== "string" || code === "") return null;
  if (!Object.prototype.hasOwnProperty.call(API_ERROR_TEXT, code)) return code;
  return typeof b?.message === "string" && b.message !== "" ? b.message : API_ERROR_TEXT[code];
}

/** 라우트가 싣는 오류 본문 — message는 있을 때만. */
export function errorBody(r: { error: string; message?: string }): { error: string; message?: string } {
  return r.message === undefined ? { error: r.error } : { error: r.error, message: r.message };
}
