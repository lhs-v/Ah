/**
 * 지도 시각 연출의 시간·이징 정본(지도 UX 스펙 2026-10-23 §4.1) — 렌더 코드에 시간 리터럴을 두지 않는다. 여기 이름만 쓴다.
 * 순수 모듈(DB·react 무의존, `"use client"` 없음).
 *
 * 연출 플래그(FX)도 여기 둔다 — 시안 v2(사용자 1차 피드백 "A/B를 하나로")에서 프리셋은 FX_FINAL 하나, 늘 켜짐(`?fx=` 없음).
 * 정식은 플래그를 지운다(분기마다 `fx.이름`이라 grep 한 번에 걷힌다).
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
/** 기존 카메라 이동 시간(fx 없음 = 현행 그대로). fx의 cameraArc는 LONG. */
export const CAMERA_LEGACY_MS = 800;
/** 위성 공전 한 바퀴(fx orbit). */
export const ORBIT_PERIOD_MS = 60000;
/** 별자리 그리기 — 별 하나당 최소 간격. */
export const TOUR_STEP_MIN_MS = 40;
/** 관측 기록 순회 판정 틱(유휴·머묾 검사 주기 — 화면 전이가 아니라 판정 해상도). */
export const TOUR_TICK_MS = 200;
/** 길게 누름(폴드 터치 문법 §3.4 — 시트 full). Android 길게 누름 기본(ViewConfiguration 500ms)과 같은 값. */
export const LONG_PRESS = 500;
// (두 번 탭 판정 DOUBLE_TAP_MS는 시안 v2에서 삭제 — 제스처는 탭·길게 누름·핀치·끌기만. 센터는 시트 버튼.)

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
    for (let i = 0; i < 6; i++) {
      const e = sx(t) - u;
      const d = dx(t);
      if (Math.abs(e) < 1e-4 || Math.abs(d) < 1e-6) break;
      t -= e / d;
    }
    // 뉴턴이 구간을 벗어나면 이분법 몇 번으로 보정
    if (t < 0 || t > 1) {
      let lo = 0, hi = 1; t = u;
      for (let i = 0; i < 12; i++) { const x = sx(t); if (x < u) lo = t; else hi = t; t = (lo + hi) / 2; }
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

// ── 연출 플래그(시안 §3·§4) ────────────────────────────────────────────────
export type FxFlags = {
  /** 별 후광(가산 합성, 오프스크린 스프라이트). 영향력 인용 상위 5%는 반경 ×1.5(구 회절 스파이크 대신). */ halo: boolean;
  /** 혜성 꼬리(전 모드). */ cometTail: boolean;
  /** 위성 공전·반사광·원경 축소. */ orbit: boolean;
  /** 선택·별자리 간선 흐름(dash offset, 주기 LONG) + 비선택 잉크 한 단계 ↓. */ flowEdges: boolean;
  /** 점화 동심원 파동 + 홉 스태거. */ ripple: boolean;
  /** 코어 가장자리 강착 띠. */ coreBand: boolean;
  /** 낙하 잔광 + 먼지 파동. */ fallGlow: boolean;
  /** 배경 시차 2층. */ parallax: boolean;
  /** 카메라 호 이동(LONG). */ cameraArc: boolean;
  /** 모드 전환 거리 순 스태거. */ modeStagger: boolean;
  /** 라벨 뒤 배경 후광. */ labelHalo: boolean;
};
/** 하나로 굳힌 연출(시안 v2) — 전부 켬. 스파이크는 코드째 걷었다("십자가가 뭐냐"). */
export const FX_FINAL: FxFlags = {
  halo: true, cometTail: true, orbit: true, flowEdges: true, ripple: true,
  coreBand: true, fallGlow: true, parallax: true, cameraArc: true, modeStagger: true, labelHalo: true,
};
