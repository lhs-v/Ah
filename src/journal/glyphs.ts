/**
 * 관측 세션 종류의 글리프·이름 한 벌 — 일지 두루마리(서버 렌더 journal-ui)와 지도 노드 카드(클라 lineage-card의 입장 줄)가 같은 것을 쓴다.
 * 순수 상수(DB·react 무의존) — `"use client"` 파일에서 값 import해도 안전하다. 세션 타입은 sessions.ts에서 type만 가져온다.
 */
import type { SessionKind } from "./sessions";

/** 종류 글리프 — 성도(◎) · 질문(?) · 권함(→) · 손으로(+) · 빈틈(○). */
export const KIND_GLYPH: Record<SessionKind, string> = { seed: "◎", chat: "?", recommend: "→", manual: "+", gap: "○" };
export const KIND_NAME: Record<SessionKind, string> = {
  seed: "초기 성도(시드)", chat: "대화의 질문", recommend: "추천 묶음", manual: "직접 추가", gap: "인용 빈틈 수집",
};
export const KIND_ORDER: SessionKind[] = ["seed", "chat", "recommend", "manual", "gap"];
