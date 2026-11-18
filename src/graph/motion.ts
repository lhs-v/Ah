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
/** 구도 카메라(지도 UX §9 — 시안): 별을 누르고 이만큼 머물면 구도를 맞춘다(이어서 누르는 동안 지도가 움직이지 않게) ·
 *  순회가 다음 별자리로 옮겨 가는 시간 = 경로 길이 비례(하한·상한 — 고정 2.4초는 멀리 갈 때 빨랐다, 사용자 폴드 피드백) ·
 *  도는 비행은 반 바퀴 3초 빠르기 · 경계 밖에서 돌아오는 시간 · 입장 뒤 첫 순회까지(그 뒤 유휴는 IDLE). */
export const CAM_DWELL_MS = 900;
export const CAM_TOUR_MIN_MS = 2000;
export const CAM_TOUR_MAX_MS = 5000;
export const CAM_TOUR_MS_PER_SPAN = 2500;
export const CAM_ROT_RAD_PER_MS = Math.PI / 3000;
export const CAM_SNAP_MS = MOTION.SHORT;
export const TOUR_ENTRY_IDLE_MS = 2000;
/** 별빛 띠(지도 UX §10 — 시안): 시트가 올라온 뒤 빛줄기가 떨어지기까지 · 빛줄기가 머무는 시간 · 연도를 펼치고 접는 전이. */
export const STRIP_BEAM_DELAY_MS = MOTION.MEDIUM;
export const STRIP_BEAM_MS = MOTION.LONG;
export const STRIP_ZOOM_MS = MOTION.MEDIUM;
/** 위성 공전 한 바퀴. (카메라 이동은 호 이동 LONG — 옛 직선 800ms 상수는 걷었다.) */
export const ORBIT_PERIOD_MS = 60000;
/** 위성 종류별 궤도 주기(스펙 §4.2 위성) — 중간 궤도(HF 모델, 반대 방향) · 바깥 궤도(HF 데이터셋). 레포(안쪽)는 ORBIT_PERIOD_MS 규칙(스타 속도) 그대로. */
export const SAT_ORBIT_MODEL_MS = 90000;
export const SAT_ORBIT_DATASET_MS = 140000;
/** 혜성 꼬리 흐름(스펙 §4.2 혜성) — 번짐 점들과 매듭이 머리 → 끝으로 한 바퀴 도는 시간(점 간격 하나 = 이 값 / N). 움직임 줄이기면 정지. */
export const COMET_FLOW_MS = 4800;
/** 혜성 스쳐 가는 먼지 한 알의 수명(스펙 §4.2 혜성 — "그 별이 움직이는 느낌"): 머리 앞에서 나서 꼬리 쪽으로 빠르게 지나가며 사라진다
 *  (워프 스타필드 — 주변이 뒤로 스치면 고정된 점도 앞으로 간다고 느낀다). 900 → 750(폴드 피드백: 지나가는 주기를 조금 줄임). 움직임 줄이기면 먼지 없음. */
export const COMET_DUST_PASS_MS = 750;
/** 위성 꼬리(별 혜성과 같은 문법의 축소판) 매듭 하나가 글리프 뒤에서 끝까지 흘러가는 시간. 움직임 줄이기면 정지. */
export const SAT_KNOT_FLOW_MS = 1600;
/** 출처 은하수 빛줄기(§13): 빛 한 알이 가스(arXiv 달)에서 물줄기의 별(학회 해)까지 흘러가는 시간 — 혜성 꼬리 흐름과 같은 느린 결. 움직임 줄이기면 알 없음. */
export const VENUE_PATH_FLOW_MS = 4800;
/** 별 떨림(scintillation — 스펙 §4.2 별, 계산 scintillation.ts): 사인 세 개의 평균 — 주기 범위 셋(별마다 id 해시로 한 값씩, 범위가 겹치지 않아
 *  합이 비주기적). 느리고 불규칙하게 — 빠르고 규칙적이면 별이 아니라 전구 같다. */
export const TWINKLE_A_MIN_MS = 2200;
export const TWINKLE_A_MAX_MS = 3800;
export const TWINKLE_B_MIN_MS = 4500;
export const TWINKLE_B_MAX_MS = 7500;
export const TWINKLE_C_MIN_MS = 9000;
export const TWINKLE_C_MAX_MS = 15000;
/** 글린트(드문 반짝) — 별마다 이 주기 범위에 한 번(id 해시), 지속 GLINT_MS(부드러운 반파). 별자리 별은 CST 범위(더 자주).
 *  글린트하는 별은 20%(fx-scale LIGHT_GLINT_SHARE)라 별 214개면 화면 전체 초당 1개 안팎. */
export const GLINT_MIN_MS = 25000;
export const GLINT_MAX_MS = 60000;
export const GLINT_CST_MIN_MS = 10000;
export const GLINT_CST_MAX_MS = 20000;
export const GLINT_MS = 420;
// (떨림·글린트 계산 scintOf·scintAt은 src/graph/scintillation.ts — 여기는 시간 상수만.)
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
/** 카메라 비행(지도 UX §9) — 처음과 끝이 모두 부드럽다. 표준 이징은 출발이 가장 빨라 먼 비행에서 화면이 튀었다. */
export const EASE_CAMERA = (u: number): number => (1 - Math.cos(Math.PI * u)) / 2;
/** 들어옴(감속). */
export const EASE_OUT = cubicBezier(0, 0, 0, 1);
/** 나감(가속). */
export const EASE_IN = cubicBezier(0.3, 0, 1, 1);
/** 같은 곡선의 CSS 문자열(DOM 애니메이션용). */
export const EASE_STANDARD_CSS = "cubic-bezier(0.2, 0, 0, 1)";
