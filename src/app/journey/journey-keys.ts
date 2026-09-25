"use client";

// 한 편 모드 키(스펙 §6.1) — j 다음 · k 이전 · Enter 기본 확인 · Esc 목록으로.
// 배선 방식은 command-palette.tsx와 같다(window keydown 1개 + cleanup). 다른 점 하나:
// **입력 포커스 중에는 전부 무시한다** — 팔레트의 ⌘K는 전역 관례라 가로채지만, 여기 j·k는
// "왜 보는가" 한 줄·거절 사유·표시명 입력에 그대로 타이핑돼야 한다.
import { useEffect } from "react";

export type JourneyKeyAction = "next" | "prev" | "confirm" | "exit";

/** 포커스 대상의 최소 형상 — DOM 타입에 묶지 않아 node 환경에서 그대로 테스트된다. */
export type KeyTargetLike = { tagName?: string; isContentEditable?: boolean } | null;

const TYPING_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
// Enter가 자기 기본 동작(누르기·따라가기)을 갖는 요소 — 여기 포커스가 있으면 Enter를 가로채지 않는다(audit A28:
// 다른 버튼에 포커스를 두고 Enter를 치면 preventDefault 뒤 [맞음]이 눌렸다). j/k/Esc는 그대로 통한다.
const ENTER_NATIVE_TAGS = new Set(["BUTTON", "A"]);

export function journeyKeyAction(key: string, target: KeyTargetLike): JourneyKeyAction | null {
  if (target) {
    if (target.isContentEditable === true) return null;
    if (target.tagName && TYPING_TAGS.has(target.tagName.toUpperCase())) return null;
    if (key === "Enter" && target.tagName && ENTER_NATIVE_TAGS.has(target.tagName.toUpperCase())) return null;
  }
  if (key === "j") return "next";
  if (key === "k") return "prev";
  if (key === "Enter") return "confirm";
  if (key === "Escape") return "exit";
  return null;
}

export function useJourneyKeys(handlers: {
  onNext?: () => void; onPrev?: () => void; onConfirm?: () => void; onExit?: () => void;
}): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return; // ⌘K 등 전역 단축키와 겹치지 않는다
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
