/**
 * 혜성 꼬리의 순수 기하(지도 UX 스펙 2026-10-23 §4.2 혜성 — 혜성 v3 정식) — 캔버스 없이 계산만(DB·react 무의존, `"use client"` 없음).
 * 렌더 src/app/graph/comet-render.ts drawCometTail이 부른다. 지역 좌표는 꼬리 방향이 +x(머리 앞 = −x), 단위는 호출측이 넘긴 ③ 반경 r3 배.
 * 수치 fx-scale COMET_*, 시간 motion COMET_FLOW_MS·COMET_DUST_PASS_MS.
 */
import {
  COMET_KNOT_N, COMET_KNOT_ALPHA, COMET_KNOT_FADE_IN,
  COMET_DUST_FROM, COMET_DUST_TO, COMET_DUST_ARC_DEG, COMET_DUST_N_MIN, COMET_DUST_N_MAX,
} from "./fx-scale";
import { COMET_FLOW_MS, COMET_DUST_PASS_MS } from "./motion";

/** 먼지 자리 해시 상수(결정적 — 같은 혜성·같은 회차는 늘 같은 자리). 회차 × CYC + 알 번호로 지날 때마다 다른 자리를 고른다. */
const DUST_HASH = 12.9898;
const DUST_CYC_HASH = 7.31;

/** 꼬리 흐름 위상(0..1 — 번짐 점·매듭이 머리 → 끝으로 COMET_FLOW_MS에 한 바퀴). seed = id 해시 위상(rad — 혜성마다 어긋남). 움직임 줄이기면 0. */
export function cometFlow(now: number, seed: number, reduced: boolean): number {
  return reduced ? 0 : (((now % COMET_FLOW_MS) / COMET_FLOW_MS + seed / (2 * Math.PI)) % 1);
}

/** 매듭 COMET_KNOT_N개 — t(0 = 머리 … 1 = 끝, 등간격으로 흐름 위상만큼 밀림)·알파(ALPHA × 머리 쪽 FADE_IN 페이드인 × (1 − t)). */
export function cometKnots(flow: number): { t: number; a: number }[] {
  const out: { t: number; a: number }[] = [];
  for (let j = 0; j < COMET_KNOT_N; j++) {
    const t = (((j / COMET_KNOT_N + flow) % 1) + 1) % 1;
    out.push({ t, a: COMET_KNOT_ALPHA * Math.min(1, t / COMET_KNOT_FADE_IN) * (1 - t) });
  }
  return out;
}

/** 혜성당 스쳐 가는 먼지 알 수 — N_MIN + (N_MAX − N_MIN) × 정규화 속도(반올림), N_MAX 안. 움직임 줄이기면 0. */
export function cometDustCount(norm: number, reduced: boolean): number {
  if (reduced) return 0;
  return Math.max(0, Math.min(COMET_DUST_N_MAX, COMET_DUST_N_MIN + Math.round((COMET_DUST_N_MAX - COMET_DUST_N_MIN) * norm)));
}

/** 먼지 알 q(0..count−1)의 지금 — 나이 a(0..1, 수명 COMET_DUST_PASS_MS) · 회차 cyc(다시 나면 바뀐다 — 궤적 버퍼를 비우는 신호) ·
 *  시작 각 th(앞 방향 기준, |th| ≤ ARC_DEG) · 시작점(x0, y0 — 머리 앞 반원 위, 중심에서 ③ × FROM) · 지금 자리(x, y — 꼬리 축과 나란히,
 *  a = 1에서 x = ③ × TO). drift = id 해시 ±3(알 위상·자리 어긋남). */
export function cometDust(
  q: number, count: number, now: number, drift: { dx: number; dy: number }, r3: number,
): { a: number; cyc: number; th: number; x0: number; y0: number; x: number; y: number } {
  const u = now / COMET_DUST_PASS_MS + q / count + (drift.dx + 3) / 6;
  const a = ((u % 1) + 1) % 1, cyc = Math.floor(u);
  const th = Math.sin((cyc * DUST_CYC_HASH + q) * DUST_HASH + drift.dy) * ((COMET_DUST_ARC_DEG * Math.PI) / 180);
  const x0 = -COMET_DUST_FROM * r3 * Math.cos(th), y0 = COMET_DUST_FROM * r3 * Math.sin(th);
  const run = (COMET_DUST_TO + COMET_DUST_FROM * Math.cos(th)) * r3;
  return { a, cyc, th, x0, y0, x: x0 + a * run, y: y0 };
}
