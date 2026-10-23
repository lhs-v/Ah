/**
 * 별 떨림(scintillation)·글린트 계산(지도 UX 스펙 2026-10-23 §4.2 별) — 순수 모듈(DB·react·DOM 무의존, `"use client"` 없음).
 * 시간 상수는 motion.ts(TWINKLE_*·GLINT_*), 진폭·몫은 fx-scale.ts(LIGHT_TWINKLE_*·LIGHT_GLINT_*)에서 읽는다 — 여기엔 리터럴이 없다.
 *
 * 떨림 s ∈ [−1, 1] = 사인 세 개의 평균. 세 주기는 별마다 id 해시로 서로 겹치지 않는 범위(2.2~3.8s · 4.5~7.5s · 9~15s)에서 한 값씩 —
 * 합이 비주기적이라 느리고 불규칙하다(전구 같은 규칙적 깜박임이 아니다). 글린트 g ∈ [0, 1]은 별마다 드문 주기에 한 번 GLINT_MS 동안의
 * sin 반파(부드러운 반짝). 글린트하는 별은 id 해시로 LIGHT_GLINT_SHARE만(별자리 별은 모두).
 * 알파는 곱이 아니라 기준을 낮춰 흔든다(1을 넘지 않게): ① 코어 알파 = 1 − CA·(1 − s)/2 · ② 알파 = 기준(≤ 1/(1 + MA)) × (1 + MA·s).
 * 코어 반지름·③은 흔들지 않는다. 움직임 줄이기면 떨림·글린트 없음(STILL — 상수).
 */
import {
  TWINKLE_A_MIN_MS, TWINKLE_A_MAX_MS, TWINKLE_B_MIN_MS, TWINKLE_B_MAX_MS, TWINKLE_C_MIN_MS, TWINKLE_C_MAX_MS,
  GLINT_MIN_MS, GLINT_MAX_MS, GLINT_CST_MIN_MS, GLINT_CST_MAX_MS, GLINT_MS,
} from "./motion";
import {
  LIGHT_TWINKLE_CORE_A, LIGHT_TWINKLE_MID, LIGHT_TWINKLE_CORE_A_CST, LIGHT_TWINKLE_MID_CST,
  LIGHT_GLINT_MID_A, LIGHT_GLINT_MID_R, LIGHT_GLINT_SHARE,
} from "./fx-scale";

/** id → 32비트 해시(결정적 — 같은 별은 늘 같은 리듬). salt로 독립 값 여럿. */
function idHash(id: string, salt = 0): number {
  let h = salt | 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); // 섞기(뒤 글자만 다른 id도 갈라지게)
  return (h ^ (h >>> 16)) >>> 0;
}
const unit16 = (h: number) => (h & 0xffff) / 0xffff;

/** 별 하나의 리듬 — 세 주기·위상, 글린트 주기·어긋남, 글린트 몫 판정 값 glintPick ∈ [0, 1](id 해시 하나). */
export type Scint = { periods: [number, number, number]; phases: [number, number, number]; glintMs: number; glintOffMs: number; glintPick: number };
/** 별 하나의 떨림·글린트 리듬(id 해시 — 결정적). inside = 별자리 별(글린트 주기가 더 짧다). */
export function scintOf(id: string, inside: boolean): Scint {
  const a = idHash(id, 1), b = idHash(id, 2), c = idHash(id, 3), d = idHash(id, 4);
  const gMin = inside ? GLINT_CST_MIN_MS : GLINT_MIN_MS, gMax = inside ? GLINT_CST_MAX_MS : GLINT_MAX_MS;
  const glintMs = gMin + (gMax - gMin) * unit16(d);
  const pick = (h: number, lo: number, hi: number) => lo + (hi - lo) * unit16(h);
  return {
    periods: [pick(a, TWINKLE_A_MIN_MS, TWINKLE_A_MAX_MS), pick(b, TWINKLE_B_MIN_MS, TWINKLE_B_MAX_MS), pick(c, TWINKLE_C_MIN_MS, TWINKLE_C_MAX_MS)],
    phases: [unit16(a >>> 16) * Math.PI * 2, unit16(b >>> 16) * Math.PI * 2, unit16(c >>> 16) * Math.PI * 2],
    glintMs, glintOffMs: unit16(d >>> 16) * glintMs,
    glintPick: unit16(idHash(id, 5)),
  };
}
/** 떨림 s ∈ [−1, 1](사인 세 개의 평균) · 글린트 g ∈ [0, 1](주기마다 GLINT_MS 동안 sin 반파 — 부드러운 반짝). */
export function scintAt(sc: Scint, nowMs: number): { s: number; g: number } {
  let s = 0;
  for (let i = 0; i < 3; i++) s += Math.sin((2 * Math.PI * nowMs) / sc.periods[i] + sc.phases[i]);
  s /= 3;
  const u = ((nowMs + sc.glintOffMs) % sc.glintMs) / GLINT_MS;
  return { s, g: u < 1 ? Math.sin(Math.PI * u) : 0 };
}
/** 이 별이 글린트하는가 — 별자리 별은 모두, 그 밖은 glintPick < LIGHT_GLINT_SHARE(별의 20%, 결정적). */
export function glints(sc: Scint, inside: boolean): boolean {
  return inside || sc.glintPick < LIGHT_GLINT_SHARE;
}

/** 별 렌더가 곱할 떨림 배율 — ① 코어 알파 · ② 알파 배율 · ② 알파 상한(기준을 낮춘 몫) · ② 반지름 배율(글린트 동안). */
export type Twinkle = { coreA: number; midMul: number; midCap: number; midRMul: number };
/** 움직임 줄이기 — 떨림·글린트 없음(상수). */
export const STILL: Twinkle = Object.freeze({ coreA: 1, midMul: 1, midCap: 1, midRMul: 1 });
/** 떨림 s·글린트 g → 배율. 별자리 별(inside)은 _CST 진폭. 글린트 g 동안 코어 알파 → 1 · ② 알파 × (1 + (MID_A − 1)·g) · ② 반지름 × (1 + (MID_R − 1)·g). */
export function twinkleOf(s: number, g: number, inside: boolean): Twinkle {
  const CA = inside ? LIGHT_TWINKLE_CORE_A_CST : LIGHT_TWINKLE_CORE_A;
  const MA = inside ? LIGHT_TWINKLE_MID_CST : LIGHT_TWINKLE_MID;
  let coreA = 1 - (CA * (1 - s)) / 2;
  let midMul = 1 + MA * s;
  let midRMul = 1;
  if (g > 0) {
    coreA += (1 - coreA) * g;
    midMul *= 1 + (LIGHT_GLINT_MID_A - 1) * g;
    midRMul = 1 + (LIGHT_GLINT_MID_R - 1) * g;
  }
  return { coreA, midMul, midCap: 1 / (1 + MA), midRMul };
}
/** 리듬 sc의 별이 nowMs에 갖는 배율(글린트는 glints가 참인 별만). reduced(움직임 줄이기)면 STILL. */
export function twinkleAt(sc: Scint, nowMs: number, inside: boolean, reduced: boolean): Twinkle {
  if (reduced) return STILL;
  const { s, g } = scintAt(sc, nowMs);
  return twinkleOf(s, glints(sc, inside) ? g : 0, inside);
}
