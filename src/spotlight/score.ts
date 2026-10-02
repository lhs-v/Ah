/**
 * 스포트라이트 점수(스펙 §3 "요인") — **순수**(DB·네트워크·Math.random·Date.now() 0).
 * Task 1 시점에는 store.bumpPref가 기대는 "내 조절" 부분만 있다. 나머지 요인은 Task 2가 채운다.
 */

/** 내 조절 배수 범위·한 번에 곱하는 값(스펙 §3 — 덜 보기 ×0.5 · 더 보기 ×1.5 누적, 0.25~2.0). */
export const PREF_RANGE = [0.25, 2.0] as const;
export const PREF_LESS = 0.5;
export const PREF_MORE = 1.5;

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** 다음 배수 — 누적 곱을 범위로 자른다. 바닥·천장에서 같은 방향을 다시 눌러도 그대로다(되돌리기는 반대 방향 또는 clearPref). */
export function nextPref(current: number, action: "less" | "more"): number {
  const cur = Number.isFinite(current) ? current : 1;
  return clamp(cur * (action === "less" ? PREF_LESS : PREF_MORE), PREF_RANGE[0], PREF_RANGE[1]);
}
