/**
 * 전역 nav 탭 목록(G-3 C) — 단일 원천. 전역 바(nav.tsx)와 슬림 변형(slim-nav.tsx:
 * 지도 헤더·리더 슬림바 인라인 탭)이 공유한다. 순수 모듈(react 미의존 — 서버·클라 공용).
 *
 * 진입 규약(스펙 §4, 2026-07-22 사용자 확정):
 *  1. 전역 nav는 예외 없이 상시 — 몰입 화면(지도·리더)은 슬림 변형이 기존 행 안에서 실현.
 *  2. 목적지당 정면 진입로는 nav 1곳 — 페이지 내 링크는 컨텍스트 운반 시에만 생존.
 *  3. 보조 진입은 역할이 달라야 생존.
 */
import type { TermKey } from "./terms";

export type NavTab = {
  term: TermKey; // 라벨은 terms.ts 소비(t) — 표기 단일 원천
  href: string; // 정면 진입로(규약 2 — 목적지당 nav 1곳)
  activePrefixes: string[]; // 활성 판정 경로(Explore는 렌즈 4곳 어디서든 active)
};

export const NAV_TABS: NavTab[] = [
  { term: "home", href: "/", activePrefixes: ["/"] },
  { term: "library", href: "/library", activePrefixes: ["/library"] },
  { term: "graph", href: "/graph", activePrefixes: ["/graph"] },
  // Explore 정면 목적지 = /tasks(Fields가 기본 탭 — LensTabs가 4렌즈 전환 담당).
  { term: "explore", href: "/tasks", activePrefixes: ["/tasks", "/concepts", "/venues", "/authors"] },
  { term: "inbox", href: "/inbox", activePrefixes: ["/inbox"] },
];

/** 경로가 탭에 해당하는지(홈은 정확히 "/", 그 외는 세그먼트 경계 prefix). */
export function isNavTabActive(pathname: string, tab: NavTab): boolean {
  return tab.activePrefixes.some((p) =>
    p === "/" ? pathname === "/" : pathname === p || pathname.startsWith(`${p}/`),
  );
}
