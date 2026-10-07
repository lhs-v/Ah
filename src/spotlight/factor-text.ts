/**
 * 점수 요인 문장 한 벌(스펙 §7 요인 내역 · §5 카드 도움말) — **순수 모듈, 값 import 0**(./types의 타입만).
 *
 * /spotlight 표의 요인 내역(spotlight-table.tsx)과 홈 카드의 호버 도움말(home/spotlight-card.tsx)이 같은 카드의 점수를 같은
 * 글자로 말해야 한다("종류 0.9 × 크기 1.3 × … = 기본 0.83" 그리고 "× 신선도 0.5 × … = 0.42"). 두 화면이 각자 문장을 짓지
 * 않게 여기 한 벌을 두고, "use client" 부품 둘이 값으로 읽는다(클라 번들 규율 — tests/home/home-structure.test.ts ·
 * tests/home/spotlight-page-structure.test.tsx의 허용 목록에 이 경로가 있다).
 * 낱말은 스펙 §7 요인 내역 예 그대로. 우변은 저장·계산된 점수다(반올림한 요인을 다시 곱하지 않는다 — 표기 오차를 점수로 만들지 않게).
 */
import type { CardFactors, LiveFactors } from "./types";

/** 문장을 만들 재료 — ScoredCard·CardView·SpotlightRow가 모두 이 모양을 갖는다. */
export type FactorInput = { factors: CardFactors; baseScore: number; live: LiveFactors; score: number };

/** 기본 점수 요인(잡이 계산 — 스펙 §3 "요인" 첫 표)과 요청 시 요인(둘째 표). */
const BASE_FACTORS: readonly (readonly [Exclude<keyof CardFactors, "demote">, string])[] = [
  ["kind", "종류"], ["magnitude", "크기"], ["rarity", "드묾"], ["distance", "거리"], ["verify", "확인"],
];
const LIVE_FACTORS: readonly (readonly [keyof LiveFactors, string])[] = [
  ["freshness", "신선도"], ["seen", "본 횟수"], ["pref", "내 조절"], ["novelty", "안 가본 곳"],
];

/** 요인 값 — 소수 둘째 자리에서 끝 0 하나만 뗀다(1.0 · 0.5 · 1.15). 자릿수가 들쭉날쭉하지 않아 칩끼리 비교가 된다. */
export function fmtFactor(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2).replace(/0$/, "") : "—";
}

/** 점수 — 소수 둘째 자리 고정. 0이 아닌데 0.01 미만이면 "<0.01"("0.00"은 "점수 없음"으로 읽힌다 — 신선도가 거의 끝난 카드). */
export function fmtScore(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return n > 0 && n < 0.005 ? "<0.01" : n.toFixed(2);
}

/** 곱셈식의 항 — neutral = 1.0(영향 없음)이라 화면이 흐리게 그린다. */
export type Term = { label: string; value: number; neutral: boolean };
export type Terms = { base: Term[]; baseScore: number; live: Term[]; score: number };

/** 곱셈식의 항. kind(종류 기본값)는 곱하는 배수가 아니라 출발값이라 "영향 없음"으로 흐리게 하지 않는다.
 *  낮춤(demote)은 수집기가 낮춘 카드에만 있다(옛 행·보통 카드엔 키가 없다) — 1이 아닐 때만 확인 뒤에 한 항으로 붙인다. */
export function factorTerms(r: FactorInput): Terms {
  const term = (label: string, value: number, multiplier: boolean): Term => ({ label, value, neutral: multiplier && fmtFactor(value) === "1.0" });
  const demote = r.factors.demote;
  const demoteTerm = demote != null && fmtFactor(demote) !== "1.0" ? [term("낮춤", demote, true)] : [];
  return {
    base: [...BASE_FACTORS.map(([k, label]) => term(label, r.factors[k], k !== "kind")), ...demoteTerm],
    baseScore: r.baseScore,
    live: LIVE_FACTORS.map(([k, label]) => term(label, r.live[k], true)),
    score: r.score,
  };
}

/** 요인 내역 두 줄의 글자판(스펙 §7) — /spotlight 행의 title·홈 카드 도움말의 점수 줄이 이 글자를 그대로 쓴다. */
export function factorLine(r: FactorInput): { base: string; live: string } {
  const t = factorTerms(r);
  const join = (ts: Term[]) => ts.map((x) => `${x.label} ${fmtFactor(x.value)}`).join(" × ");
  return { base: `${join(t.base)} = 기본 ${fmtScore(t.baseScore)}`, live: `× ${join(t.live)} = ${fmtScore(t.score)}` };
}
