/**
 * 전역 nav 탭 목록(G-3 C) — 단일 원천. 전역 바(nav.tsx)와 슬림 변형(slim-nav.tsx:
 * 리더 슬림바 인라인 탭)이 공유한다. 순수 모듈(react 미의존 — 서버·클라 공용).
 *
 * 진입 규약(스펙 §4, 2026-07-22 사용자 확정):
 *  1. 전역 nav는 예외 없이 상시 — 몰입 화면 예외는 리더 하나뿐(슬림 변형이 기존 행 안에서 실현).
 *     G-3 3라운드(사용자 "왜 그래프에서 nav 포맷이 바뀌나"): 지도도 전역 바로 통일 — 슬림 변형은
 *     세로 공간이 본문 판독에 직결되는 리더만 남는다.
 *  2. 목적지당 정면 진입로는 nav 1곳 — 페이지 내 링크는 컨텍스트 운반 시에만 생존.
 *  3. 보조 진입은 역할이 달라야 생존.
 */
import type { TermKey } from "./terms";

/** 전역 nav 바 고정 높이(px) — nav.tsx가 이 값으로 렌더하고, 뷰포트 고정 화면(지도)이
 *  캔버스 높이 계산(calc(100vh - NAV_BAR_H))에 같은 값을 소비한다(이중 산정 방지).
 *  구성: 상하 패딩 6+6 + 콘텐츠 32(우측 상태 점 링크 minHeight CHIP_MIN_H — 2026-10-20 전엔 ⌘K 버튼) + 하단 보더 1 = 45. */
export const NAV_BAR_H = 45;

export type NavTab = {
  term: TermKey; // 라벨은 terms.ts 소비(t) — 표기 단일 원천
  href: string; // 정면 진입로(규약 2 — 목적지당 nav 1곳)
  activePrefixes: string[]; // 활성 판정 경로(Explore는 렌즈 4곳 어디서든 active)
};

export const NAV_TABS: NavTab[] = [
  { term: "home", href: "/", activePrefixes: ["/"] },
  { term: "library", href: "/library", activePrefixes: ["/library"] },
  { term: "graph", href: "/graph", activePrefixes: ["/graph"] },
  // Explore 정면 목적지 = /concepts(2026-10-20 — 전엔 /tasks). 근거: 사용자의 중심은 앵커·개념이다(10-01 /concepts 재설계 ·
  //   10-19 결정). 렌즈 사이 이동은 LensTabs(7칸)가 맡는다. /benchmarks는 감사 B5 A112에서 추가(전엔 어느 칸도 활성되지 않았다).
  // /anchors는 2026-10-20 렌즈 줄 첫 칸이 되며 추가(앵커 화면에서 Explore 탭이 켜진다).
  { term: "explore", href: "/concepts", activePrefixes: ["/anchors", "/tasks", "/concepts", "/benchmarks", "/venues", "/authors", "/institutions"] },
  { term: "inbox", href: "/inbox", activePrefixes: ["/inbox"] },
];

/** 탭 맨 경로 목록 — backLinkRedundant(nav-back.ts)의 coveredTabs 인자용(G-3 3라운드:
 *  전역 nav가 보이는 모든 백링크 수신처가 공유 — "← Home"류 순수 중복 백링크 숨김). */
export const NAV_TAB_HREFS: readonly string[] = NAV_TABS.map((tab) => tab.href);

/** 경로가 탭에 해당하는지(홈은 정확히 "/", 그 외는 세그먼트 경계 prefix). */
export function isNavTabActive(pathname: string, tab: NavTab): boolean {
  return tab.activePrefixes.some((p) =>
    p === "/" ? pathname === "/" : pathname === p || pathname.startsWith(`${p}/`),
  );
}
