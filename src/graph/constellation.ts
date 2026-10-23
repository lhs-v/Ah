/**
 * 별자리(지도 UX 스펙 2026-10-23 §1 관측 기록 순회·별자리 · §7 구현 기록) — 순수 모듈(DB·react 무의존, `"use client"` 없음).
 * 지도 클라(graph3-client)는 여기 함수를 부르기만 한다.
 *
 * 밝기 정규화(사용자 2차 피드백): 별이 적은 질문은 선이 너무 옅고 많은 질문은 그물처럼 진해졌다 — 선 알파를 별 수 n의 제곱근에
 * 반비례로 두고 위아래를 막는다. 선 폭은 화면 고정 두 단(n ≤ 8이면 굵게), 별자리 별 후광은 같은 문턱에서 두 단으로 넓힌다.
 * 초기 성도(seed) 세션은 서재 시작의 한 덩어리라 별이 많고 질문이 아니므로 **한 단계 옅게**(알파 ×0.5, 후광 보정 없음).
 */
import type { SessionKind } from "@/journal/sessions";

/** 정규화 기준 별 수 — 이 수에서 선 알파가 LINE_ALPHA_AT_REF, 선 폭·후광이 굵은 단에서 가는 단으로 넘어간다. */
export const CONSTELLATION_REF_N = 8;
const LINE_ALPHA_AT_REF = 0.6;
const LINE_ALPHA_MIN = 0.3;
const LINE_ALPHA_MAX = 0.8;
/** 선 폭(화면 px) — n ≤ REF · n > REF. */
const LINE_W_FEW = 2;
const LINE_W_MANY = 1.5;
/** 별자리 별 후광 반경 보정 — n ≤ REF · n > REF. 초기 성도는 1(보정 없음). */
const HALO_BOOST_FEW = 2.0;
const HALO_BOOST_MANY = 1.5;
/** 초기 성도 선 알파 배율(한 단계 옅게). */
export const SEED_ALPHA_MUL = 0.5;
/** 초기 성도 별자리 이름 — 시드 세션은 질문이 아니라 서재 첫 덩어리. */
export const SEED_NAME = "초기 성도";

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export type ConstellationStyle = { lineAlpha: number; lineWidth: number; haloBoost: number };

/** 별 n개 별자리의 선 알파 = clamp(0.6 × √(8/n), 0.3, 0.8) · 선 폭 = n ≤ 8이면 2px 아니면 1.5px(화면 고정) ·
 *  별자리 별 후광 보정 = n ≤ 8이면 ×2.0 아니면 ×1.5. seed면 알파 ×0.5·후광 보정 1. n < 1은 1로 본다. */
export function constellationStyle(n: number, seed = false): ConstellationStyle {
  const k = Math.max(1, n);
  const few = k <= CONSTELLATION_REF_N;
  const alpha = clamp(LINE_ALPHA_AT_REF * Math.sqrt(CONSTELLATION_REF_N / k), LINE_ALPHA_MIN, LINE_ALPHA_MAX);
  return {
    lineAlpha: seed ? alpha * SEED_ALPHA_MUL : alpha,
    lineWidth: few ? LINE_W_FEW : LINE_W_MANY,
    haloBoost: seed ? 1 : few ? HALO_BOOST_FEW : HALO_BOOST_MANY,
  };
}

/** 별자리 이름(성도 글씨) — 초기 성도는 고정 이름, 나머지는 질문 라벨. */
export function constellationName(s: { kind: SessionKind; label: string }): string {
  return s.kind === "seed" ? SEED_NAME : s.label;
}
