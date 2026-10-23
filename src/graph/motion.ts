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
/** 별 = 점광원 시안 깜박임(별자리 별에만) — 주기 범위. 별마다 id 해시로 이 사이 한 값(twinklePeriodMs). */
export const TWINKLE_MIN_MS = 2400;
export const TWINKLE_MAX_MS = 4000;
/** id → 32비트 해시(결정적 — 같은 별은 늘 같은 리듬). */
function idHash(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return h >>> 0;
}
/** 모든 별의 아주 약한 깜박임(별자리 밖 포함 — 4차 피드백 "깜박임이 안 보인다") — 주기 범위. */
export const TWINKLE_BASE_MIN_MS = 3000;
export const TWINKLE_BASE_MAX_MS = 6000;
/** 깜박임 주기(ms, min..max — 기본 TWINKLE_MIN_MS..TWINKLE_MAX_MS)와 위상(rad, 0..2π) — id 해시의 아래·위 16비트로 따로. */
export function twinkleOf(id: string, minMs: number = TWINKLE_MIN_MS, maxMs: number = TWINKLE_MAX_MS): { periodMs: number; phase: number } {
  const h = idHash(id);
  return {
    periodMs: minMs + (maxMs - minMs) * ((h & 0xffff) / 0xffff),
    phase: ((h >>> 16) / 0xffff) * Math.PI * 2,
  };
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
