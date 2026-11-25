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
 *
 * 혜성 기준(지도 UX 스펙 §11 — 규모 대비 성장률)의 재료도 여기 둔다 — "창 안에 보정 점프가 있었나"(citationJumpOf)는 속도와 같은 창으로
 * 재는 같은 규칙이고, 점수·문턱은 src/graph/comet-rise.ts가 한다.
 */
import { MIN_VELOCITY_INTERVAL_DAYS } from "@/recommend/rank";
// 규모 사전값(점수 분모의 +50) — 보정 점프의 바닥도 같은 값이다. 클라이언트도 읽는 순수 상수라 comet-rise에 둔다(이 모듈은 rank.ts를 거쳐 DB에 닿는다).
import { GROWTH_SIZE_PRIOR, isRising, riseScoreOf } from "./comet-rise";

/** 속도를 재는 창(일) — 가장 늦은 관측에서 거꾸로. 시간 상수지만 연출(motion.ts)이 아니라 데이터 창이라 여기 둔다. */
export const VELOCITY_WINDOW_DAYS = 28;

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

export type CitationObservation = { observedAt: Date; citationCount: number };
export type StarObservation = { observedAt: Date; stars: number };

/** 창의 양 끝 — 가장 늦은 점과, 그보다 창(VELOCITY_WINDOW_DAYS) 안에서 가장 이른 점. 점이 둘 미만이면 null. 속도와 소식(인용 급증의 from → to)이 같은 끝을 쓴다. */
function windowEnds<T extends { at: number }>(points: readonly T[]): { first: T; last: T } | null {
  if (points.length < 2) return null;
  let last = points[0];
  for (const p of points) if (p.at > last.at) last = p;
  let first = last;
  for (const p of points) if (p.at < first.at && last.at - p.at <= VELOCITY_WINDOW_DAYS * DAY_MS) first = p;
  return { first, last };
}

/** 관측 점들(시각·값) → 주당 증가. 가장 늦은 점과 그보다 창 안에서 가장 이른 점이 6일 이상 떨어져 있어야 값, 아니면 null. */
function windowVelocity(points: readonly { at: number; value: number }[]): number | null {
  const ends = windowEnds(points);
  if (!ends) return null;
  const span = ends.last.at - ends.first.at;
  if (span < MIN_VELOCITY_INTERVAL_DAYS * DAY_MS) return null;
  return (ends.last.value - ends.first.value) / (span / WEEK_MS);
}

/** 인용 관측 → 주당 인용 증가(실측만 — 위 규칙). */
export function citationVelocityOf(rows: readonly CitationObservation[]): number | null {
  return windowVelocity(rows.map((r) => ({ at: r.observedAt.getTime(), value: r.citationCount })));
}

/** 레포 하나의 스타 관측(repo_star_history) → 주당 스타 증가(실측만 — 같은 규칙·같은 창). */
export function starVelocityOf(rows: readonly StarObservation[]): number | null {
  return windowVelocity(rows.map((r) => ({ at: r.observedAt.getTime(), value: r.stars })));
}

/**
 * 창 안에 보정 점프가 있었나(혜성 기준 — 지도 UX 스펙 §11). 속도와 같은 이력·같은 창(가장 늦은 관측에서 28일)을 본다.
 * 보정 점프 = 이웃한 두 관측 사이에 (앞 값 + GROWTH_SIZE_PRIOR)보다 크게 뛴 걸음 — 규모가 한 번에 두 배를 넘었다. 속도는 창 전체를 재므로
 * 창 안 어디의 점프든 속도를 부풀린다: NeRF는 11-02 → 11-05에 0 → 928로 뛰고(S2 레코드 보정으로 보인다) 그 뒤로도 사흘마다 수백씩 늘어,
 * 점프를 보지 않으면 규모 대비 성장률 1위가 된다(11-18 주 38%). 점프가 창을 벗어나면 다시 본다. 관측이 둘 미만이면 false(속도도 없다).
 * 이웃한 관측끼리 늘었는지(꾸준함)는 보지 않는다 — 스냅숏·재수확이 다른 날 다른 원천으로 점을 찍어 사이 걸음의 0이 흔하다.
 */
export function citationJumpOf(rows: readonly CitationObservation[]): boolean {
  const pts = rows.map((r) => ({ at: r.observedAt.getTime(), value: r.citationCount })).sort((a, b) => a.at - b.at);
  if (pts.length < 2) return false;
  const last = pts[pts.length - 1];
  const win = pts.filter((p) => last.at - p.at <= VELOCITY_WINDOW_DAYS * DAY_MS);
  for (let i = 1; i < win.length; i++) if (win[i].value - win[i - 1].value > win[i - 1].value + GROWTH_SIZE_PRIOR) return true;
  return false;
}

/** 방금 혜성이 된 논문의 소식 재료 — 창의 양 끝(from → to) · 주당 인용 · 규모 대비 성장률. */
export type NewlyRising = { from: CitationObservation; to: CitationObservation; perWeek: number; growth: number };

/**
 * 방금 혜성이 되었나(서재 소식 '인용 급증' — 2026-11-25 사용자 "둘 다 개선해줘": 지도 혜성과 한 규칙). 지금 이력으로 혜성 기준(comet-rise isRising —
 * 실측 속도 · 창 안 보정 점프 없음 · 규모 대비 성장률 주 2%)을 넘고, 가장 늦은 관측 날을 빼고 보면 넘지 않았다 — 이미 혜성이던 논문은 소식이 아니다
 * (그래서 규칙을 바꾼 첫 회차에 지금의 혜성 전부가 한꺼번에 소식이 되지 않는다). 규모(citationCount)는 지도 별과 같은 칸(papers.citation_count)을
 * 두 판정에 같이 쓴다. 넘었으면 소식의 수와 기간(창의 양 끝)을, 아니면 null.
 */
export function newlyRisingOf(rows: readonly CitationObservation[], citationCount: number | null): NewlyRising | null {
  const stateOf = (obs: readonly CitationObservation[]) => ({
    id: "", kind: "paper", citationVelocity: citationVelocityOf(obs), citationCount, citationJump: citationJumpOf(obs),
  });
  const now = stateOf(rows);
  if (!isRising(now)) return null;
  const latest = Math.max(...rows.map((r) => r.observedAt.getTime()));
  if (isRising(stateOf(rows.filter((r) => r.observedAt.getTime() < latest)))) return null;
  const ends = windowEnds(rows.map((r) => ({ at: r.observedAt.getTime(), obs: r })))!;
  return { from: ends.first.obs, to: ends.last.obs, perWeek: now.citationVelocity!, growth: riseScoreOf(now)! };
}
