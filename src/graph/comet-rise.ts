/**
 * 혜성 기준(지도 UX 스펙 §11) — 별 혜성을 무엇으로 고르나. 순수 모듈(DB·react 무의존, `"use client"` 없음 — 지도 클라이언트가 그래프 로드
 * 때 한 번 부른다). 재료는 서버 query2가 노드에 싣는 세 칸: 인용 속도(citationVelocity) · 인용 수(citationCount — 별 크기와 같은 칸) ·
 * 보정 점프(citationJump — citation-velocity citationJumpOf, 속도와 같은 이력·같은 창).
 *
 * **기본 `rise` = 규모 대비 성장률**(사용자 11-18 "규모 대비 성장률은 도입" · 같은 날 문턱 주 2%로 확정):
 *   혜성 ⇔ 인용 속도가 있다(실측 두 점·6일 이상 — citation-velocity) ∧ 창(28일) 안에 보정 점프가 없다 ∧
 *   인용 속도 ÷ (인용 수 + GROWTH_SIZE_PRIOR) ≥ RISE_MIN_GROWTH_PER_WEEK(주 2%).
 *   몫(상위 20%)이 아니라 문턱이다 — 혜성 수는 실제로 제 규모보다 빨리 느는 논문 수를 따른다. 예전 자격 둘은 뺐다: "6일 간격 둘 연속
 *   증가"가 막으려던 한 번 뛴 수는 문턱 2%에 없었고(11-18 실측: 혜성 56편 중 창 안에서 늘어난 걸음이 한 번뿐인 논문 0) 그 조건은
 *   새로 들어왔거나 고르지 않게 늘어난 논문 22편만 막았다(56 → 34) · "주 1편 이상"은 문턱에 들어 있다(0.02 × 50 = 1).
 *   꼬리 정규화 = 고른 혜성 **전체**에서 점수의 log 자(riseNorm).
 * **비교용 `velocity`**(`?comets=velocity` — 혜성 2묶음 R15, 11-18까지 기본): 인용 속도 > 0 중 상위 COMET_TOP_SHARE(20%, 문턱 동률 포함 —
 *   comet-heading topShareOf) · 꼬리 정규화 = log1p(속도) ÷ log1p(최댓값, 1 이상). 많이 인용된 논문이 속도도 커서 작은 영역이 묻혔다.
 * 바뀌는 것은 고르기·꼬리뿐 — 카드 "인용 +n/주"는 그대로 실제 인용 속도(node.citationVelocity)를 읽는다(점수는 화면에 수로 내지 않는다).
 */
import { topShareOf } from "./comet-heading";

/** 혜성 기준 둘 — `rise` = 규모 대비 성장률(기본) · `velocity` = 예전 인용 속도 상위 20%(비교용). 순서 = 지도 고르기 줄 순서. */
export const COMET_RULES = ["rise", "velocity"] as const;
export type CometRule = (typeof COMET_RULES)[number];

/** `?comets=` 값 → 혜성 기준. `velocity`만 예전 기준이고 나머지(없음·demo·오타·지운 시안 `rise-all`)는 규모 대비 성장률. */
export function cometRuleOf(v: string | null | undefined): CometRule {
  return v === "velocity" ? "velocity" : "rise";
}

/** 혜성 문턱(사용자 11-18) — 주마다 제 규모(인용 수 + 50)의 2% 이상 새로 인용된다 = 이 속도가 한 해 이어지면 지금 규모만큼 더 받는다. */
export const RISE_MIN_GROWTH_PER_WEEK = 0.02;

/** 규모 사전값 — 점수 분모 = 인용 수 + 이 값. 인용이 거의 없는 논문이 분모 0 근처에서 튀지 않게 하는 바닥이고, 같은 값이 보정 점프의
 *  바닥이다(citation-velocity citationJumpOf — 이웃한 두 관측 사이에 (앞 값 + 이 값)보다 크게 뛰면 규모가 한 번에 두 배를 넘었다:
 *  11-18 이력 3,350점 중 그런 걸음은 NeRF 0 → 928 하나). 순수 상수라 서버 모듈(citation-velocity)이 여기서 읽는다. */
export const GROWTH_SIZE_PRIOR = 50;

/** 고르기에 쓰는 노드 칸(G2Node의 부분 — 테스트도 같은 모양을 넘긴다). */
export type CometCandidate = {
  id: string;
  kind: string;
  citationVelocity: number | null;
  citationCount: number | null;
  citationJump: boolean;
};

/** 규모 대비 성장률 — 주당 새 인용 ÷ (인용 수 + GROWTH_SIZE_PRIOR). 속도가 없거나 창 안에 보정 점프가 있으면 null. 논문만(스텁 제외). */
export function riseScoreOf(n: CometCandidate): number | null {
  if (n.kind !== "paper" || n.citationJump || n.citationVelocity == null) return null;
  return n.citationVelocity / (Math.max(0, n.citationCount ?? 0) + GROWTH_SIZE_PRIOR);
}

/** 혜성인가(규모 대비 성장률이 문턱 이상) — 지도 혜성 고르기(pickComets rise)와 서재 소식 '인용 급증'(citation-velocity newlyRisingOf →
 *  events/paper-events emitCitationRiseNews, 2026-11-25)이 같은 한 술어를 읽는다. */
export function isRising(n: CometCandidate): boolean {
  const score = riseScoreOf(n);
  return score != null && score >= RISE_MIN_GROWTH_PER_WEEK;
}

/** 고른 혜성 전체의 점수 log 자 — 가장 작은 점수 0 → 가장 큰 점수 1(하나뿐이거나 모두 같으면 1). 점수는 모두 ≥ 문턱(> 0). */
export function riseNorm(scoreById: ReadonlyMap<string, number>): Map<string, number> {
  const vals = [...scoreById.values()];
  if (vals.length === 0) return new Map();
  const lo = Math.min(...vals), hi = Math.max(...vals);
  return new Map([...scoreById].map(([id, s]) => [id, hi > lo ? Math.log(s / lo) / Math.log(hi / lo) : 1]));
}

/** 별 혜성 고르기 한 벌 — id → 점수(성장률 = 위 riseScoreOf, 예전 = 인용 속도)와 id → 정규화(0..1, 꼬리 길이·먼지 수). 둘 다 같은 id 집합. */
export function pickComets(
  nodes: readonly CometCandidate[], rule: CometRule,
): { scoreById: Map<string, number>; normById: Map<string, number> } {
  const papers = nodes.filter((n) => n.kind === "paper");
  if (rule === "velocity") {
    const scoreById = topShareOf(papers.map((n) => ({ id: n.id, score: n.citationVelocity })));
    const max = Math.max(1, ...scoreById.values());
    return { scoreById, normById: new Map([...scoreById].map(([id, v]) => [id, Math.log1p(v) / Math.log1p(max)])) };
  }
  const scoreById = new Map<string, number>();
  for (const n of papers) if (isRising(n)) scoreById.set(n.id, riseScoreOf(n)!);
  return { scoreById, normById: riseNorm(scoreById) };
}
