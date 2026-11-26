/**
 * 카드 요약·소개 시안(지도 UX 스펙 §12 · 2026-11-26) — 주소 `?card=first|full|fold`. 순수(서버 페이지와 클라 카드가 같이 읽는다 — "use client" 모듈의
 * 함수는 서버 컴포넌트에서 부를 수 없어 여기 둔다). first(기본) = 첫 문장 + 더 보기 · full = 전부 · fold = 머리 한 줄로 접음. 고르면 이 토글은 지운다.
 */
export type LeadMode = "first" | "full" | "fold";
export const parseLeadMode = (v: string | string[] | null | undefined): LeadMode => (v === "full" || v === "fold" ? v : "first");
