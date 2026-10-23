/**
 * 지도 시각 연출의 시간·이징 정본(지도 UX 스펙 2026-10-23 §4.1) — 렌더 코드에 시간 리터럴을 두지 않는다. 여기 이름만 쓴다.
 * 순수 모듈(DB·react 무의존, `"use client"` 없음). 연출 수치(반경·알파·배율)는 fx-scale.ts.
 * 연출은 하나로 늘 켜져 있다(플래그·프리셋 없음) — 움직임 줄이기만 motionOf(true)로 시간을 접는다.
 */

/** 시간 표(ms) — §4.1. MICRO 호버·흐림 해제 · SHORT 페이드·줄 교체·코어 밝아짐 · MEDIUM 파동·낙하·잡힘 · LONG 카메라·모드 전환·별자리 그리기 · DWELL 기록 한 줄 머묾 · IDLE 유휴 판정. */
export const MOTION = { MICRO: 150, SHORT: 300, MEDIUM: 600, LONG: 1200, DWELL: 6000, IDLE: 8000 } as const;
export type Motion = { [K in keyof typeof MOTION]: number };

/** 움직임 줄이기(prefers-reduced-motion)면 MICRO 외 전부 0(페이드만) — 머묾·유휴 판정은 시간 판정이라 그대로 둔다. */
export function motionOf(reduced: boolean): Motion {
  if (!reduced) return { ...MOTION };
  return { MICRO: MOTION.MICRO, SHORT: 0, MEDIUM: 0, LONG: 0, DWELL: MOTION.DWELL, IDLE: MOTION.IDLE };
}

/** 표 밖이지만 옮겨 온 지도 상수(값 그대로 — §4.1 "리플레이 18s·장면 회전·배경 회전 상수는 그대로 이 표로"). */
export const REPLAY_TOTAL_MS = 18000;
/** 배경·코어 강착 회전(rad/ms) — 0.8°/s. */
export const BG_ROT_RATE = ((0.8 * Math.PI) / 180) / 1000;
/** 장면 회전(rad/ms) — 2°/min(유휴 IDLE 뒤 시작). */
export const SCENE_ROT_RATE = ((2 * Math.PI) / 180) / 60000;
/** 위성 공전 한 바퀴. (카메라 이동은 호 이동 LONG — 옛 직선 800ms 상수는 걷었다.) */
export const ORBIT_PERIOD_MS = 60000;
/** 별 = 점광원 시안(`?stars=light`) 위성 궤도 주기 — 중간 궤도(HF 모델, 반대 방향) · 바깥 궤도(HF 데이터셋). 레포(안쪽)는 ORBIT_PERIOD_MS 규칙 그대로. */
export const SAT_ORBIT_MODEL_MS = 90000;
export const SAT_ORBIT_DATASET_MS = 140000;
/** 별 = 점광원 시안 혜성 꼬리 흐름 — 번짐 점들이 머리 → 끝으로 한 바퀴 도는 시간(점 간격 하나 = 이 값 / N). 움직임 줄이기면 정지. */
export const COMET_FLOW_MS = 4800;
/** 별 = 점광원 시안 떨림(scintillation): 사인 세 개의 평균 — 주기 범위 셋(별마다 id 해시로 한 값씩, 범위가 겹치지 않아 합이 비주기적).
 *  6차 피드백("별 같은 깜박임이 아니다, 주기가 빠르다" — 전구 같았다): 0.9~1.6s + 2.5~4.5s → 2.2~3.8s · 4.5~7.5s · 9~15s(느리고 불규칙). */
export const TWINKLE_A_MIN_MS = 2200;
export const TWINKLE_A_MAX_MS = 3800;
export const TWINKLE_B_MIN_MS = 4500;
export const TWINKLE_B_MAX_MS = 7500;
export const TWINKLE_C_MIN_MS = 9000;
export const TWINKLE_C_MAX_MS = 15000;
/** 글린트(드문 반짝) — 별마다 이 주기 범위에 한 번(id 해시), 지속 GLINT_MS(부드러운 반파). 별자리 별은 CST 범위.
 *  6차 피드백: 6~14s·160ms → 25~60s·420ms(별 214개면 화면 전체 초당 1개 미만), 별자리 별 3~6s → 10~20s. */
export const GLINT_MIN_MS = 25000;
export const GLINT_MAX_MS = 60000;
export const GLINT_CST_MIN_MS = 10000;
export const GLINT_CST_MAX_MS = 20000;
export const GLINT_MS = 420;
/** id → 32비트 해시(결정적 — 같은 별은 늘 같은 리듬). salt로 독립 값 여럿. */
function idHash(id: string, salt = 0): number {
  let h = salt | 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b); // 섞기(뒤 글자만 다른 id도 갈라지게)
  return (h ^ (h >>> 16)) >>> 0;
}
const unit16 = (h: number) => (h & 0xffff) / 0xffff;
/** glintPick ∈ [0, 1] — id 해시 하나. 호출측이 몫(fx-scale LIGHT_GLINT_SHARE)과 견줘 이 별이 글린트하는지 정한다. */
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
/** 별자리 그리기 — 별 하나당 최소 간격. */
export const TOUR_STEP_MIN_MS = 40;
/** 관측 기록 순회 판정 틱(유휴·머묾 검사 주기 — 화면 전이가 아니라 판정 해상도). */
export const TOUR_TICK_MS = 200;
/** 길게 누름(폴드 터치 문법 §3.4 — 시트 full). Android 길게 누름 기본(ViewConfiguration 500ms)과 같은 값. */
export const LONG_PRESS = 500;
// (두 번 탭 판정은 두지 않는다 — 제스처는 탭·길게 누름·핀치·끌기만. 센터+Z2는 시트 머리 `이 별로 →` 버튼.)

/** cubic-bezier(x1,y1,x2,y2) — CSS와 같은 곡선. x(t)=u를 뉴턴 몇 번으로 풀고 y(t)를 낸다(프레임당 수십 회 호출이라 충분히 싸다). */
function cubicBezier(x1: number, y1: number, x2: number, y2: number): (u: number) => number {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (u: number) => {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    let t = u;
    let ok = false;
    for (let i = 0; i < 6; i++) {
      const e = sx(t) - u;
      if (Math.abs(e) < 1e-5) { ok = true; break; }
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= e / d;
      if (t < 0 || t > 1) break;
    }
    // 뉴턴이 수렴하지 못하면(구간 이탈·기울기 0 — 예: x1 = x2 = 0인 EASE_OUT 앞쪽) 이분법으로 푼다(x(t)는 [0,1]에서 단조).
    if (!ok) {
      let lo = 0, hi = 1;
      for (let i = 0; i < 30; i++) { t = (lo + hi) / 2; if (sx(t) < u) lo = t; else hi = t; }
      t = (lo + hi) / 2;
    }
    return sy(t);
  };
}

/** 단계 페이드 상태 — 목표가 바뀐 순간의 수준(from)·시각(at)과 지금 목표(to). at = −∞면 처음부터 목표값(첫 화면은 즉시). */
export type StepFade = { to: number; from: number; at: number };
export const newStepFade = (to = 0): StepFade => ({ to, from: to, at: -Infinity });
/** 목표 target으로 dur 동안 EASE_STANDARD로 다가간 지금 수준. 목표가 바뀌면 지금 수준에서 다시 출발한다(f를 고친다 — 프레임 핫패스라
 *  새 객체를 만들지 않는다). dur 0이면 즉시. */
export function stepFade(f: StepFade, target: number, now: number, dur: number): number {
  const level = () => (dur <= 0 ? f.to : f.from + (f.to - f.from) * EASE_STANDARD(Math.min(1, Math.max(0, (now - f.at) / dur))));
  if (target !== f.to) { f.from = f.at === -Infinity ? target : level(); f.to = target; f.at = now; }
  return level();
}

/** 표준(움직임 전반) — Material standard. */
export const EASE_STANDARD = cubicBezier(0.2, 0, 0, 1);
/** 들어옴(감속). */
export const EASE_OUT = cubicBezier(0, 0, 0, 1);
/** 나감(가속). */
export const EASE_IN = cubicBezier(0.3, 0, 1, 1);
/** 같은 곡선의 CSS 문자열(DOM 애니메이션용). */
export const EASE_STANDARD_CSS = "cubic-bezier(0.2, 0, 0, 1)";
