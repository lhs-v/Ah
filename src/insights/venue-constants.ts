/** venue 예약어·표시 상수(§9) — 클라이언트 안전 단일 원천(07-19 리뷰: 리터럴 7곳 파편화 정리).
 * venue-lens/venue-shift(서버 — drizzle 의존)와 분리해 클라 부품(graph3-client 등)이 DB 계층
 * 없이 import한다. NONE_SLUG = 미게재 예약 키 — /venues·서재 ?venue=·지도 ?venue=가 공유,
 * ingest 가드가 실제 venue slug로의 생성을 차단한다(venues.ts). */
export const NONE_SLUG = "none";
export const UNPUBLISHED = "미게재(arXiv 직행)";
