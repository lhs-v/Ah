/**
 * 사람 보기의 이동 말(엔티티 지도 스펙 §9.6) — 순수(DB·react 0). 기관 카드의 `오간 사람이 있는 기관` 줄(`OpenAI에서 Anthropic으로`)이 쓴다.
 * `오간 사람` 렌즈의 말은 2단계(2026-11-18)부터 기관 스펙 §17.1 용어집 한 벌(institutions/position-words.ts — 묶음 행 `A → B · N명 · 2021–2022년`,
 * 카드 자리 줄)로 옮겼다. 옛 "두 근거 사이" · "첫 쪽 · v9 첫 쪽" 말(betweenText · endText · basisText · groupLine · personLine)은 지웠다 — 근거는 출처 칸이 진다.
 * 방향은 색이 아니라 낱말("에서 … 로")과 하늘의 화살로만 가른다(sources §4-2 — 금·청록은 인용 방향 몫). 이름 옆에 기호를 붙이지 않는다(§4-4).
 */
import { euro } from "@/lib/ko-particle";

/** 조사 로/으로 — 공용 한 벌(lib/ko-particle.ts euro — 논문 페이지 뒤 기록 줄과 같은 규칙. DeepSeek·Inc처럼 끝 철자가 k·c여도 읽는 소리가 홀소리면 "로"). */
export function roParticle(name: string): "로" | "으로" {
  return euro(name);
}

/** "OpenAI에서 Anthropic으로" — 출발·도착을 낱말로. */
export function fromToText(from: string, to: string): string {
  return `${from}에서 ${to}${roParticle(to)}`;
}
