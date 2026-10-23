/**
 * 관측 기록 순회(idle tour) 상태 기계(지도 UX 스펙 2026-10-23 §1) — 순수 reducer. 시간은 늘 인자로 받는다(Date·performance 무의존).
 * 순수 모듈(DB·react 무의존, `"use client"` 없음). 지도 클라는 useReducer로 돌리고 판정 틱마다 tick을 보낸다.
 *
 * 상태: 유휴 → (IDLE 지나면) 기록(running, 지금 기록 sid) → (DWELL마다) 다음 기록 … 손이 닿으면 멈춤(줄은 남고 흐림이 풀린다) →
 *   다시 유휴 IDLE이면 멈춘 다음 기록부터 재개. 기록 줄을 누르면 그 질문 **고정**(pinned — 별자리·줄이 남는다), 고정 중에 누르면 **목록**.
 *   빈 곳을 누르면 고정·목록 해제(없으면 멈춘 줄 거두기). 선택·검색·리플레이·시트·팝오버(blocked)나 고정·목록 중에는 시작하지 않고,
 *   그런 상태가 생기면 도는 줄을 거둔다. 초기 성도(seed) 차례는 별자리 없이 기록 줄·이름만 DWELL의 절반(tourLook).
 * 마지막 손 시각(lastInput)은 상태가 아니라 tick 인자다 — 포인터 이동마다 상태를 바꾸면 지도 전체가 다시 그려진다.
 * 같은 상태면 같은 객체를 돌려준다(React가 다시 그리지 않게).
 */
import type { SessionKind } from "@/journal/sessions";

export type TourState = {
  /** 지금 기록(순회 중이거나 멈춰 둔 줄). 고정과 별개. */
  sid: string | null;
  /** 도는 중(흐림 켜짐). false + sid = 멈춤. */
  running: boolean;
  /** 고정된 질문. */
  pinned: string | null;
  /** 질문 목록 펼침. */
  listOpen: boolean;
  /** 이번 순회가 시작된 시각 — 그 뒤 손이 닿으면 멈춘다. */
  startedAt: number;
  /** 지금 기록으로 넘어온 시각(DWELL 판정). */
  at: number;
};

export type TourEvent =
  /** 판정 틱 — order = 순회 순서(tourOrder), blocked = 바깥 막는 상태(선택·검색·리플레이·시트·팝오버), lastInput = 마지막 손 시각,
   *  seeds = 초기 성도 세션 id(머묾 DWELL × SEED_DWELL_MUL — tourLook). */
  | { type: "tick"; now: number; lastInput: number; order: readonly string[]; blocked: boolean; idleMs: number; dwellMs: number; seeds?: ReadonlySet<string> }
  /** 기록 줄 누름. */
  | { type: "record" }
  /** 질문 고정(목록·노드 카드 "이 세션 짚기"·딥링크) — null = 해제. */
  | { type: "pin"; sid: string | null }
  /** `질문` 버튼·칩 — 목록 펼침/접기. */
  | { type: "toggleList" }
  /** 지도 빈 곳 누름. */
  | { type: "empty" };

export const tourInit = (pinned: string | null = null): TourState =>
  ({ sid: null, running: false, pinned, listOpen: false, startedAt: 0, at: 0 });

/** 초기 성도 머묾 배율 — 별자리를 그리지 않으니 기록 줄·이름만 DWELL의 절반. */
export const SEED_DWELL_MUL = 0.5;

/** 세션 종류별 보이는 법(사용자 2026-10-23 "여전히 초기 성도가 가장 눈에 띈다"): 초기 성도(seed)는 별자리를 그리지 않는다 —
 *  선·후광 보정·코어 밝힘·흐림 없이 관측 기록 줄과 지도 위 이름만, 머묾은 DWELL × SEED_DWELL_MUL. 순회·고정·`?session=` 모두 같은 규칙. */
export function tourLook(kind: SessionKind): { drawStars: boolean; dwellMul: number } {
  return kind === "seed" ? { drawStars: false, dwellMul: SEED_DWELL_MUL } : { drawStars: true, dwellMul: 1 };
}

/** 순회 순서 — 최신 → 과거, 초기 성도(seed)는 마지막, 지도에 보이는 별이 0인 세션(재관측·미해결만)은 건너뛴다. sessions는 at 오름차순. */
export function tourOrder(sessions: readonly { id: string; kind: SessionKind; paperIds: readonly string[] }[], visible: ReadonlySet<string>): string[] {
  const xs = [...sessions].reverse().filter((s) => s.paperIds.some((id) => visible.has(id)));
  return [...xs.filter((s) => s.kind !== "seed"), ...xs.filter((s) => s.kind === "seed")].map((s) => s.id);
}

const next = (order: readonly string[], sid: string | null) => order[((sid ? order.indexOf(sid) : -1) + 1) % order.length];

export function tourReducer(s: TourState, e: TourEvent): TourState {
  switch (e.type) {
    case "tick": {
      const blocked = e.blocked || s.pinned != null || s.listOpen;
      if (e.order.length === 0 || blocked) {
        return s.running || s.sid ? { ...s, running: false, sid: null } : s;
      }
      if (s.running) {
        if (e.lastInput > s.startedAt) return { ...s, running: false }; // 손 — 멈춤(줄 유지)
        const dwell = s.sid && e.seeds?.has(s.sid) ? e.dwellMs * SEED_DWELL_MUL : e.dwellMs; // 초기 성도는 절반(tourLook)
        if (e.now - s.at >= dwell) return { ...s, sid: next(e.order, s.sid), at: e.now };
        return s;
      }
      if (e.now - e.lastInput >= e.idleMs) {
        // 시작·재개 — 멈춰 둔 줄이 있으면 그다음 기록부터, 없으면 맨 위(최신)부터.
        return { ...s, sid: next(e.order, s.sid), running: true, startedAt: e.now, at: e.now };
      }
      return s;
    }
    case "record":
      if (s.pinned) return { ...s, listOpen: !s.listOpen };
      if (s.sid) return { ...s, pinned: s.sid, sid: null, running: false };
      return s;
    case "pin":
      return { ...s, pinned: e.sid, listOpen: false, sid: null, running: false };
    case "toggleList":
      return { ...s, listOpen: !s.listOpen };
    case "empty":
      if (s.pinned || s.listOpen) return { ...s, pinned: null, listOpen: false, sid: null, running: false };
      if (s.sid) return { ...s, sid: null, running: false };
      return s;
  }
}

/** 움직임 줄이기(§1): 그리기 애니메이션 없이 줄 교체와 별자리가 즉시 바뀐다(페이드 MICRO만). 유휴·머묾 판정 시간은 그대로.
 *  m = motionOf(reduced) 결과. draw = 별자리 그리기 총 시간, swap = 기록 줄 교체·흐림 전이 시간. */
export function tourTimes(m: { MICRO: number; SHORT: number; LONG: number; DWELL: number; IDLE: number }, reduced: boolean) {
  return { idle: m.IDLE, dwell: m.DWELL, draw: reduced ? 0 : m.LONG, swap: reduced ? m.MICRO : m.SHORT || m.MICRO };
}
