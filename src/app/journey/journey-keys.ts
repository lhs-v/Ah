"use client";

// 한 편 모드 키(스펙 §6.1) — j 다음 · k 이전 · Enter 기본 확인 · Esc 목록으로.
// 배선 방식은 command-palette.tsx와 같다(window keydown 1개 + cleanup). 다른 점 하나:
// **입력 포커스 중에는 전부 무시한다** — 팔레트의 ⌘K는 전역 관례라 가로채지만, 여기 j·k는
// "왜 보는가" 한 줄·거절 사유·표시명 입력에 그대로 타이핑돼야 한다.
//
// 덱 공용(감사 B5 A110): 한 건씩 넘기는 덱(/inbox 수집 복구 한 편 모드 · /venues/confirm)이 같은 키를 쓴다 —
// useDeckKeys가 그 공용 훅이다(j/k = 이전·다음 카드, Enter = 카드의 기본 판단 버튼 클릭, Esc = 나가기).
// 판정(journeyKeyAction)과 배선(useJourneyKeys)은 그대로이고, 덱마다 달랐던 "활성일 때만·기본 버튼 ref 클릭"만 한 벌로 모았다.
// 리더(/papers/[id])의 j/k는 스크롤이라 이 훅을 쓰지 않는다(리더는 읽기 화면이지 덱이 아니다 — 의도된 차이).
import { useEffect, useMemo, useRef, type RefObject } from "react";

export type JourneyKeyAction = "next" | "prev" | "confirm" | "exit";

/** 포커스 대상의 최소 형상 — DOM 타입에 묶지 않아 node 환경에서 그대로 테스트된다. */
export type KeyTargetLike = { tagName?: string; isContentEditable?: boolean } | null;

const TYPING_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
// Enter가 자기 기본 동작(누르기·따라가기)을 갖는 요소 — 여기 포커스가 있으면 Enter를 가로채지 않는다(audit A28:
// 다른 버튼에 포커스를 두고 Enter를 치면 preventDefault 뒤 [맞음]이 눌렸다). j/k/Esc는 그대로 통한다.
const ENTER_NATIVE_TAGS = new Set(["BUTTON", "A"]);

/**
 * 입력 포커스 규칙(덱 공용) — 이 키를 포커스 대상에게 맡겨야 하면 true(덱이 가로채지 않는다).
 * 입력·textarea·select·contenteditable은 모든 키를, 버튼·링크는 Enter만 가져간다. 인박스 무대 키
 * (src/app/inbox/inbox-stage-logic.ts stageKeyAction)도 같은 규칙을 쓴다.
 */
export function keyBelongsToTarget(key: string, target: KeyTargetLike): boolean {
  if (!target) return false;
  if (target.isContentEditable === true) return true;
  const tag = target.tagName?.toUpperCase();
  if (tag && TYPING_TAGS.has(tag)) return true;
  return key === "Enter" && tag != null && ENTER_NATIVE_TAGS.has(tag);
}

/** 수정키 규칙(덱 공용) — ⌘·Ctrl·Alt가 눌렸으면 전역 단축키(⌘K 등)의 몫이라 덱은 손대지 않는다. */
export function hasCommandModifier(e: { metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }): boolean {
  return e.metaKey === true || e.ctrlKey === true || e.altKey === true;
}

export function journeyKeyAction(key: string, target: KeyTargetLike): JourneyKeyAction | null {
  if (keyBelongsToTarget(key, target)) return null;
  if (key === "j") return "next";
  if (key === "k") return "prev";
  if (key === "Enter") return "confirm";
  if (key === "Escape") return "exit";
  return null;
}

/** 덱 키 옵션 — active가 거짓이면 아무 키도 아무 일도 하지 않는다(목록 모드·빈 덱·두 덱 중 비활성 쪽). */
export type DeckKeyOptions = {
  active: boolean;
  onNext: () => void;
  onPrev: () => void;
  /** Enter가 누를 기본 판단 버튼(카드가 자기 첫 판단 버튼에 붙인다). 비었으면 Enter는 아무 일도 하지 않는다. */
  primaryRef: RefObject<{ click: () => void } | null>;
  onExit?: () => void;
};

/** 행동 → 덱 동작(순수 — 테스트 경계). 처리했으면 true. */
export function runDeckKey(action: JourneyKeyAction, o: DeckKeyOptions): boolean {
  if (!o.active) return false;
  if (action === "next") { o.onNext(); return true; }
  if (action === "prev") { o.onPrev(); return true; }
  if (action === "confirm") { const b = o.primaryRef.current; if (!b) return false; b.click(); return true; }
  if (!o.onExit) return false;
  o.onExit();
  return true;
}

/** 덱 공용 훅 — 최신 옵션은 ref로 읽어 keydown 리스너를 한 번만 붙인다(M-7: 렌더마다 떼였다 붙지 않게). */
export function useDeckKeys(opts: DeckKeyOptions): void {
  const ref = useRef(opts);
  useEffect(() => { ref.current = opts; });
  const handlers = useMemo(() => ({
    onNext: () => { runDeckKey("next", ref.current); },
    onPrev: () => { runDeckKey("prev", ref.current); },
    onConfirm: () => { runDeckKey("confirm", ref.current); },
    onExit: () => { runDeckKey("exit", ref.current); },
  }), []);
  useJourneyKeys(handlers);
}

export function useJourneyKeys(handlers: {
  onNext?: () => void; onPrev?: () => void; onConfirm?: () => void; onExit?: () => void;
}): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (hasCommandModifier(e)) return; // ⌘K 등 전역 단축키와 겹치지 않는다
      const action = journeyKeyAction(e.key, e.target as KeyTargetLike);
      if (!action) return;
      const fn = action === "next" ? handlers.onNext
        : action === "prev" ? handlers.onPrev
        : action === "confirm" ? handlers.onConfirm
        : handlers.onExit;
      if (!fn) return;
      e.preventDefault();
      fn();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handlers]);
}
