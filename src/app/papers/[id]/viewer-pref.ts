/**
 * 원문 접힘의 서버 쪽 사본(2026-11-18) — 순수 모듈(서버 page.tsx와 클라 reader-shell.tsx가 함께 읽는다 — "use client" 모듈의 상수는 서버에서 값이 아니라
 * 참조로 오므로 여기 둔다). 접힘의 정본은 브라우저 저장소(paper:viewer:collapsed — collapsible-viewer.tsx)이고, 이 쿠키는 그 값을 따라 적는 사본이다:
 * 서버가 첫 그림을 접힌 채로 그려 수화 뒤 펼침 → 접힘으로 튀지 않게(저장소는 서버가 못 읽는다). 클라가 수화 뒤 저장소 값으로 맞추고 쿠키를 다시 적는다.
 */
export const VIEWER_COLLAPSED_COOKIE = "paper_viewer_collapsed";

/** 쿠키·저장소 값 → 접힘("1"만 접힘 — 저장소 키와 같은 값). */
export const isViewerCollapsed = (raw: string | null | undefined): boolean => raw === "1";

/** document.cookie에 넣을 한 줄 — 경로 전체 · 1년 · 같은 사이트. */
export const viewerCollapsedCookie = (collapsed: boolean): string =>
  `${VIEWER_COLLAPSED_COOKIE}=${collapsed ? "1" : "0"}; path=/; max-age=31536000; samesite=lax`;
