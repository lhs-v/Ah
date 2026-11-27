"use client";

// 슬림 nav 인라인 탭(G-3 D → 3라운드에서 리더 전용) — "전역 nav 상시"(규약 1)의 리더 쪽 실현체.
// 리더 /papers/[id]는 세로 공간이 본문 판독 면적에 직결되는 유일한 화면이라 전역 바 대신 이 탭이
// 슬림 바 기존 행 안에서(백링크 옆·높이 추가 없이) 같은 목적지 목록(NAV_TABS 단일 원천)을 제공한다
// — 의도된 예외(규약 1의 "슬림 변형" 조항). 지도 /graph는 3라운드(사용자 "왜 그래프에서 nav 포맷이
// 바뀌나")에서 전역 바로 통일되어 여기서 빠졌다 — 구 5칸 분기(compact prop)도 함께 제거.
// 아이콘 없이 텍스트 축약·현재 화면 강조. ⌘K 버튼 필수 포함(palette:open). 전역 바의 ⌘K 버튼은 2026-10-20 운영 상태 점으로
// 바뀌었지만 여기는 그대로다 — 몰입 화면 예외라 상태 점을 넣지 않고(홈 비율 스펙 §2 "내비 유틸리티"), 팔레트 진입 버튼은 남긴다.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV_TABS, isNavTabActive } from "./nav-tabs";
import { t } from "./terms";
import { FS, FS_BADGE } from "@/app/home/home-scale";

// 감사 G-3: compact 탭 집합의 단일 원천 — 리더 백링크 dedup(reader-shell coveredTabs)이 같은 목록을
// 파생 소비한다(구현이 두 파일에 독립 인코딩돼 무언 드리프트하던 결함 수리).
export const COMPACT_TERMS = ["home", "library", "graph"] as const;
export const COMPACT_TAB_HREFS = NAV_TABS.filter((tab) => (COMPACT_TERMS as readonly string[]).includes(tab.term)).map((tab) => tab.href);

export default function SlimNavTabs() {
  const pathname = usePathname();
  // 리더 슬림바는 좁다(백링크·제목·점화 버튼과 동거) — COMPACT_TERMS 3칸만 + ⌘K.
  const tabs = NAV_TABS.filter((tab) => (COMPACT_TERMS as readonly string[]).includes(tab.term));
  return (
    // 탭 묶음은 줄어들 수 있고 모자라면 그 안에서 밀린다(.slim-tabs — 2026-11-27 Reflow, 전역 메뉴 .gnav-tabs와 같은 방식).
    <span className="slim-tabs">
      {tabs.map((tab) => {
        const active = isNavTabActive(pathname, tab);
        return (
          <Link
            key={tab.term}
            href={tab.href}
            style={{
              fontSize: FS[0],
              padding: "2px 7px",
              borderRadius: 5,
              textDecoration: "none",
              color: active ? "var(--text)" : "var(--muted)",
              background: active ? "var(--border)" : "transparent",
              fontWeight: active ? 600 : 400,
              whiteSpace: "nowrap",
            }}
          >
            {t(tab.term)}
          </Link>
        );
      })}
      <button
        onClick={() => window.dispatchEvent(new CustomEvent("palette:open"))}
        aria-label="커맨드 팔레트 열기 (Ctrl+K)"
        style={{
          marginLeft: 4,
          fontSize: FS_BADGE,
          padding: "2px 6px",
          borderRadius: 5,
          border: "1px solid var(--border)",
          background: "transparent",
          color: "var(--muted)",
          cursor: "pointer",
          lineHeight: 1.4,
          whiteSpace: "nowrap",
        }}
      >
        ⌘K
      </button>
    </span>
  );
}
