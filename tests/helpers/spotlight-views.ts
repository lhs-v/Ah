/**
 * 홈 스포트라이트 렌더 테스트의 CardView 견본 — 2026-10-02 탐침의 실제 모양(인용 급증 · PPO)을 본떴다.
 * vitest는 TZ=UTC라 로컬 시각 문자열 = UTC다(VIEW_NOW 12:00, occurredAt 09:00 → "3시간 전" · title "10-02 09:00").
 */
import type { CardView } from "@/spotlight/types";

export const VIEW_NOW = new Date("2026-10-02T12:00:00").getTime();

export function cardView(over: Partial<CardView> = {}): CardView {
  return {
    id: "c-surge",
    kind: "citation_surge",
    family: "world",
    kindLabel: "인용 급증",
    glyph: "↗",
    auto: false,
    subject: "Proximal Policy Optimization Algorithms",
    payload: "31,090 → 31,535",
    delta: { text: "+445", tone: "up" },
    reason: "서재 7편이 인용",
    bodyStyle: "figure",
    attribution: "",
    context: "",
    href: "/papers/p-ppo",
    anchor: { name: "Reinforcement Learning", hue: "#5ecb8a" },
    occurredAt: new Date("2026-10-02T09:00:00").toISOString(),
    visited: false,
    dwellMs: 8000,
    // 점수 재료(호버 도움말의 점수 줄) — 급증 0.9 × 크기 1.3 × 드묾 0.71 = 기본 0.83, × 신선도 0.5 = 0.42
    factors: { kind: 0.9, magnitude: 1.3, rarity: 0.71, distance: 1, verify: 1 },
    baseScore: 0.8307,
    live: { freshness: 0.5, seen: 1, pref: 1, novelty: 1 },
    score: 0.4154,
    ...over,
  };
}
