/**
 * UUID 검증 한 벌(감사 A74: 정규식 5벌을 합쳤다 — anchors/validate · authors/author-identity ·
 * entity-sections/logic · venues/assign · jobs/signals).
 *
 * 응답 규칙(사용자 판정 2026-09-25): **경로 id** 형식 오류 = 404 `{ error: "not_found" }`(없는 것과 구별하지
 * 않는다), **본문 인자** 형식 오류 = 400. 형식이 틀린 id를 그대로 DB에 넘기면 Postgres uuid 캐스트가
 * 던져 500이 된다 — 그래서 [id] 라우트는 진입부에서 parseIdParam으로 거른다.
 *
 * 순수 모듈 — import 0(DB·네트워크 없음. Response는 웹 표준 전역).
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

/** 경로 id 관문. 통과면 null, 형식 오류면 바로 돌려줄 404 응답. 쓰임: `const bad = parseIdParam(id); if (bad) return bad;` */
export function parseIdParam(id: string): Response | null {
  return isUuid(id) ? null : Response.json({ error: "not_found" }, { status: 404 });
}
