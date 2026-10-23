/**
 * 인용·스타 속도(혜성 2묶음 — 별 혜성·위성 꼬리의 재료). 순수 함수(DB 접근 없음 — 서버 쪽 query2가 이력 행을 읽어 넘긴다).
 *
 * **실측만**(코디네이터 2026-10-23 — 우려 1): 관측이 두 점 이상이고 MIN_VELOCITY_INTERVAL_DAYS(추천 rank.ts — 6일) 이상 떨어졌을 때만
 * 값을 낸다. 연평균 폴백(추천 velocityOf의 폴백 가지)·repo_stats.starsPerHour 폴백은 쓰지 않는다 — 한 점뿐인 논문을 "오래 많이
 * 인용됨"으로 혜성에 올리면 급증이 아니라 누적을 말하게 된다. 그래서 0072 백필 직후 별 혜성은 0개이고, 다음 S2 재수확부터 뜬다.
 *
 * **최근 창 4주**(우려 2): 속도 = 가장 늦은 관측과, 그보다 VELOCITY_WINDOW_DAYS 이내에서 가장 이른 관측의 차 / 주. 창 밖의 오래된 점은
 * 보지 않는다 — 이력이 몇 달 쌓여도 지금의 급증이 긴 평균에 묻히지 않게. 창은 "지금"이 아니라 가장 늦은 관측에서 잰다.
 * 6일 문턱은 추천과 같은 상수(rank.ts MIN_VELOCITY_INTERVAL_DAYS — 같은 날 다른 원천 두 값으로 튀는 속도를 막는 근거가 같다).
 */
import { MIN_VELOCITY_INTERVAL_DAYS } from "@/recommend/rank";

/** 속도를 재는 창(일) — 가장 늦은 관측에서 거꾸로. 시간 상수지만 연출(motion.ts)이 아니라 데이터 창이라 여기 둔다. */
export const VELOCITY_WINDOW_DAYS = 28;

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

export type CitationObservation = { observedAt: Date; citationCount: number };
export type StarObservation = { observedAt: Date; stars: number };

/** 관측 점들(시각·값) → 주당 증가. 가장 늦은 점과 그보다 창 안에서 가장 이른 점이 6일 이상 떨어져 있어야 값, 아니면 null. */
function windowVelocity(points: readonly { at: number; value: number }[]): number | null {
  if (points.length < 2) return null;
  let last = points[0];
  for (const p of points) if (p.at > last.at) last = p;
  let first = last;
  for (const p of points) if (p.at < first.at && last.at - p.at <= VELOCITY_WINDOW_DAYS * DAY_MS) first = p;
  const span = last.at - first.at;
  if (span < MIN_VELOCITY_INTERVAL_DAYS * DAY_MS) return null;
  return (last.value - first.value) / (span / WEEK_MS);
}

/** 인용 관측 → 주당 인용 증가(실측만 — 위 규칙). */
export function citationVelocityOf(rows: readonly CitationObservation[]): number | null {
  return windowVelocity(rows.map((r) => ({ at: r.observedAt.getTime(), value: r.citationCount })));
}

/** 레포 하나의 스타 관측(repo_star_history) → 주당 스타 증가(실측만 — 같은 규칙·같은 창). */
export function starVelocityOf(rows: readonly StarObservation[]): number | null {
  return windowVelocity(rows.map((r) => ({ at: r.observedAt.getTime(), value: r.stars })));
}
