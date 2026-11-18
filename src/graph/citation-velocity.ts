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
 * 혜성 기준 시안(지도 UX 스펙 §11 · `?comets=rise|rise-all`)의 재료도 여기 둔다 — "꾸준히 늘었나"(citationSteadyOf)는 같은 창·같은 문턱으로
 * 재는 같은 규칙이고, 점수·고르기는 src/graph/comet-rise.ts가 한다.
 */
import { MIN_VELOCITY_INTERVAL_DAYS } from "@/recommend/rank";
// 규모 사전값(점수 분모의 +50) — 보정 점프의 바닥도 같은 값이다. 클라이언트도 읽는 순수 상수라 comet-rise에 둔다(이 모듈은 rank.ts를 거쳐 DB에 닿는다).
import { GROWTH_SIZE_PRIOR } from "./comet-rise";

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

/**
 * 인용이 꾸준히 늘었나(혜성 기준 시안 `?comets=rise|rise-all` — 지도 UX 스펙 §11). 속도와 같은 창(28일)·같은 문턱(6일)으로 둘을 본다.
 *
 * ① **최근 측정 간격 둘이 모두 늘었다**: 측정 간격 = MIN_VELOCITY_INTERVAL_DAYS(6일) 이상 떨어진 두 관측 — 속도를 잴 수 있는 가장 짧은 간격.
 *    가장 늦은 관측 L에서 거꾸로 M = L보다 6일 이상 이른 관측 중 가장 늦은 것, F = M보다 6일 이상 이른 관측 중 가장 늦은 것(창 안).
 *    F → M · M → L 두 간격 모두 늘었어야 한다 — 한 번 뛴 수는 한 간격에만 들어가므로 떨어진다. 이웃한 관측끼리(1~3일) 비교하지 않는 이유:
 *    스냅숏(3일)과 재수확이 다른 날 다른 원천으로 점을 찍어 사이에 0이 흔하다(11-18: 연속 간격의 절반이 0 · MemoryBank 주 17.8편이
 *    마지막 두 걸음 +0·+3) — 6일 문턱이 속도에서 막는 것과 같은 흔들림이다.
 * ② **창 안에 보정 점프가 없다**: 이웃한 두 관측 사이에 (앞 값 + GROWTH_SIZE_PRIOR)보다 크게 뛴 적이 없다. 속도는 창 전체를 재므로 창 안
 *    어디의 점프든 속도를 부풀린다 — NeRF는 11-02 → 11-05에 0 → 928로 뛰고 그 뒤로도 사흘마다 +65·+162·+102·+233이라 ①만으로는
 *    통과하고 성장률 1위가 된다. 점프가 창(28일)을 벗어나면 다시 본다.
 * 관측이 모자라면(창 안에 F가 없으면 — 이력 12일 미만) false.
 */
export function citationSteadyOf(rows: readonly CitationObservation[]): boolean {
  if (rows.length < 3) return false;
  const pts = rows.map((r) => ({ at: r.observedAt.getTime(), value: r.citationCount })).sort((a, b) => a.at - b.at);
  const last = pts[pts.length - 1];
  const win = pts.filter((p) => last.at - p.at <= VELOCITY_WINDOW_DAYS * DAY_MS);
  for (let i = 1; i < win.length; i++) if (win[i].value - win[i - 1].value > win[i - 1].value + GROWTH_SIZE_PRIOR) return false; // ②
  const gap = MIN_VELOCITY_INTERVAL_DAYS * DAY_MS;
  const before = (at: number) => {
    for (let i = win.length - 1; i >= 0; i--) if (at - win[i].at >= gap) return win[i];
    return null;
  };
  const mid = before(last.at);
  if (!mid) return false;
  const first = before(mid.at);
  return first != null && mid.value > first.value && last.value > mid.value; // ①
}
