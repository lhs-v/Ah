/**
 * 인용 속도(혜성 2묶음 A·B — 별 혜성의 재료). 순수 함수(DB 접근 없음 — 서버 쪽 query2가 이력 행을 읽어 넘긴다).
 *
 * 재료는 paper_citation_history(0072)의 관측 점들. 가장 이른·가장 늦은 관측이 MIN_VELOCITY_INTERVAL_DAYS(추천 rank.ts — 6일) 이상
 * 떨어져 있으면 두 점의 차 / 주 수, 아니면 연평균을 주로 환산한 폴백 — **수식은 추천의 velocityOf 한 벌**(중복 구현 금지):
 * 이른 점을 prev, 늦은 점을 지금 관측으로 넘기면 velocityOf가 간격 판정·폴백을 그대로 한다.
 * 관측이 없으면 null(인용 수를 모른다).
 */
import { velocityOf } from "@/recommend/rank";

export type CitationObservation = { observedAt: Date; citationCount: number };

/** 관측 점들 → 주당 인용 증가. year = 발표 연도(폴백의 연수), now = 폴백 기준 시각. 관측 0이면 null. */
export function citationVelocityOf(rows: readonly CitationObservation[], year: number | null, now: Date): number | null {
  if (rows.length === 0) return null;
  let first = rows[0], last = rows[0];
  for (const r of rows) {
    if (r.observedAt.getTime() < first.observedAt.getTime()) first = r;
    if (r.observedAt.getTime() > last.observedAt.getTime()) last = r;
  }
  return velocityOf({
    citationCount: last.citationCount,
    countedAt: last.observedAt,
    prevCitationCount: first === last ? null : first.citationCount,
    prevCountedAt: first === last ? null : first.observedAt,
    year,
  }, now);
}
