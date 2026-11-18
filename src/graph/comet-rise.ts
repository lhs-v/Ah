/**
 * 혜성 기준(지도 UX 스펙 §11 — 2026-11-18 시안 `?comets=rise|rise-all`) — 별 혜성을 무엇으로 고르나. 순수 모듈(DB·react 무의존, `"use client"`
 * 없음 — 지도 클라이언트가 그래프 로드 때 한 번 부른다). 재료는 서버 query2가 노드에 싣는 세 칸: 인용 속도(citationVelocity) · 인용 수
 * (citationCount — 별 크기와 같은 칸) · 꾸준한 증가(citationSteady — citation-velocity citationSteadyOf, 같은 이력·같은 창).
 *
 * **지금**(기본 `velocity` — 혜성 2묶음 R15, 이 파일로 옮겼을 뿐 같은 계산): 인용 속도 > 0 중 상위 COMET_TOP_SHARE(20%, 문턱 동률 포함 —
 *   comet-heading topShareOf) · 꼬리 정규화 = log1p(속도) ÷ log1p(최댓값, 1 이상). 많이 인용된 논문이 속도도 커서 작은 영역이 묻힌다 —
 *   11-18 실측 421편(속도 > 0 260편): Image generation 20 · 잔여 14 · Reasoning 12 · Reinforcement Learning 5 · Agents 1 · Agent Memory 0 ·
 *   Memory Lifecycle 0. 빛살 후보(영향력 인용 상위 5%) 22편도 전부 혜성이라 빛살이 하나도 보이지 않았다(혜성 별엔 빛살을 붙이지 않는다 — star-render).
 * **규모 대비 성장률**(사용자 11-18 승인 "규모 대비 성장률" + 코디네이터 제안 영역별 몫):
 *   ① 자격 = 인용이 꾸준히 늘었다(citationSteady: 최근 측정 간격(6일 이상) 둘 모두 증가 ∧ 창 안 보정 점프 없음) ∧ 주당 평균 증가(인용 속도)
 *      ≥ RISE_MIN_PER_WEEK. 한 번 뛴 수(S2 수 보정)는 ①에서 떨어진다.
 *   ② 점수 = 인용 속도 ÷ (인용 수 + GROWTH_SIZE_PRIOR) — 주마다 제 규모(+50)의 몇 %씩 느나.
 *   ③ `rise`(추천) = 영역(지도 앵커 anchorId — 잔여도 한 영역)마다 자격 있는 논문의 상위 COMET_TOP_SHARE(올림 — 자격 1편이면 1편, 0편이면 0).
 *      `rise-all` = 같은 ①②로 전체에서 상위 COMET_TOP_SHARE(올림, 영역 몫 없음 — 비교용).
 *   꼬리 정규화 = 고른 혜성 **전체**에서 점수의 log 자(riseNorm). 영역마다 따로 재면 조용한 영역의 1등도 가장 긴 꼬리를 받아 크기가 거짓말을 한다.
 * 바뀌는 것은 고르기·꼬리뿐 — 카드 "인용 +n/주"는 그대로 실제 인용 속도(node.citationVelocity)를 읽는다(점수는 화면에 수로 내지 않는다).
 */
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { cmpStr } from "@/lib/cmp";
import { COMET_TOP_SHARE, topShareOf } from "./comet-heading";

/** 혜성 기준 셋 — `velocity` = 지금(기본) · `rise` = 규모 대비 성장률 + 영역별 몫 · `rise-all` = 규모 대비 성장률, 전체에서. */
export const COMET_RULES = ["velocity", "rise-all", "rise"] as const;
export type CometRule = (typeof COMET_RULES)[number];

/** `?comets=` 값 → 혜성 기준. 기본(없음·demo·오타)은 규모 대비 성장률 전체(rise-all — 사용자 2026-11-18 "규모 대비 성장률은 도입" ·
 *  영역별 할당은 실데이터에서 작은 영역을 오히려 줄여 기본에서 뺐다: Agent Memory 2→1 · Agents 3→1, 자격 논문이 적어서). 비교용으로
 *  `velocity`(예전 기준 — 인용 속도 상위 20%)와 `rise`(영역별 할당)를 남긴다. */
export function cometRuleOf(v: string | null | undefined): CometRule {
  return v === "rise" || v === "velocity" ? v : "rise-all";
}

/** 주당 평균 증가 하한(자격 ①) — 4주에 4편 미만은 "오른다"고 말하지 않는다. */
export const RISE_MIN_PER_WEEK = 1;

/** 규모 사전값 — 점수 분모 = 인용 수 + 이 값. 인용이 거의 없는 논문이 분모 0 근처에서 튀지 않게 하는 바닥이고, 같은 값이 보정 점프의
 *  바닥이다(citation-velocity citationSteadyOf ② — 이웃한 두 관측 사이에 (앞 값 + 이 값)보다 크게 뛰면 규모가 한 번에 두 배를 넘었다:
 *  11-18 이력 3,350점 중 그런 걸음은 NeRF 0 → 928 하나). 순수 상수라 서버 모듈(citation-velocity)이 여기서 읽는다. */
export const GROWTH_SIZE_PRIOR = 50;

/** 고르기에 쓰는 노드 칸(G2Node의 부분 — 테스트도 같은 모양을 넘긴다). */
export type CometCandidate = {
  id: string;
  kind: string;
  anchorId: string | null;
  citationVelocity: number | null;
  citationCount: number | null;
  citationSteady: boolean;
};

/** 규모 대비 성장률 점수(②) — 자격(①)이 없으면 null. 논문만(스텁 제외). */
export function riseScoreOf(n: CometCandidate): number | null {
  if (n.kind !== "paper" || !n.citationSteady || n.citationVelocity == null || !(n.citationVelocity >= RISE_MIN_PER_WEEK)) return null;
  return n.citationVelocity / (Math.max(0, n.citationCount ?? 0) + GROWTH_SIZE_PRIOR);
}

type Scored = { id: string; score: number; velocity: number };

/** 상위 몫 — 점수 내림차순(같으면 인용 속도 큰 쪽 → id 순) 앞에서 ceil(편수 × share)편. 몫이 정확히 올림 수라 문턱 동률을 더 넣지 않는다
 *  (−1e-9: 부동소수 곱이 정수 위로 넘쳐 한 편 더 드는 것을 막는다). */
function topCeil(scored: readonly Scored[], share: number): Scored[] {
  const k = Math.ceil(scored.length * share - 1e-9);
  return [...scored].sort((a, b) => b.score - a.score || b.velocity - a.velocity || cmpStr(a.id, b.id)).slice(0, k);
}

/** 고른 혜성 전체의 점수 log 자 — 가장 작은 점수 0 → 가장 큰 점수 1(하나뿐이거나 모두 같으면 1). 점수는 모두 > 0(자격 ①이 속도 ≥ 1을 요구). */
export function riseNorm(scoreById: ReadonlyMap<string, number>): Map<string, number> {
  const vals = [...scoreById.values()];
  if (vals.length === 0) return new Map();
  const lo = Math.min(...vals), hi = Math.max(...vals);
  return new Map([...scoreById].map(([id, s]) => [id, hi > lo ? Math.log(s / lo) / Math.log(hi / lo) : 1]));
}

/** 별 혜성 고르기 한 벌 — id → 점수(지금 = 인용 속도, 성장률 = ②)와 id → 정규화(0..1, 꼬리 길이·먼지 수). 둘 다 같은 id 집합. */
export function pickComets(
  nodes: readonly CometCandidate[], rule: CometRule, share: number = COMET_TOP_SHARE,
): { scoreById: Map<string, number>; normById: Map<string, number> } {
  const papers = nodes.filter((n) => n.kind === "paper");
  if (rule === "velocity") {
    const scoreById = topShareOf(papers.map((n) => ({ id: n.id, score: n.citationVelocity })), share);
    const max = Math.max(1, ...scoreById.values());
    return { scoreById, normById: new Map([...scoreById].map(([id, v]) => [id, Math.log1p(v) / Math.log1p(max)])) };
  }
  const byDomain = new Map<string, Scored[]>();
  const qualified: Scored[] = [];
  for (const n of papers) {
    const score = riseScoreOf(n);
    if (score == null) continue;
    const s = { id: n.id, score, velocity: n.citationVelocity as number };
    qualified.push(s);
    const domain = n.anchorId ?? RESIDUAL_ANCHOR.key;
    byDomain.set(domain, [...(byDomain.get(domain) ?? []), s]);
  }
  const picked = rule === "rise-all" ? topCeil(qualified, share) : [...byDomain.values()].flatMap((qs) => topCeil(qs, share));
  const scoreById = new Map(picked.map((s) => [s.id, s.score]));
  return { scoreById, normById: riseNorm(scoreById) };
}
