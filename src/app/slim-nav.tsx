"use client";

// 슬림 nav 인라인 탭(G-3 D) — 몰입 화면(지도 헤더·리더 슬림바)에서 "전역 nav 상시"(규약 1)의
// 실현체. 전역 바(nav.tsx)는 두 화면에서 계속 숨긴다(이중 표시 방지) — 대신 이 탭이 기존 행
// 안에서(백링크 옆·높이 추가 없이) 같은 목적지 목록(NAV_TABS 단일 원천)을 제공한다.
// 아이콘 없이 텍스트 축약·현재 화면 강조. ⌘K 버튼 필수 포함(palette:open — nav와 같은 문법).

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV_TABS, isNavTabActive } from "./nav-tabs";
import { t } from "./terms";

export default function SlimNavTabs({ compact = false }: { compact?: boolean }) {
  const pathname = usePathname();
  // 리더 슬림바는 좁다(백링크·제목·점화 버튼과 동거) — compact는 Home·Library·Graph 3칸만.
  // 지도 헤더는 여유가 있어 5칸 전부. ⌘K는 양쪽 다 필수.
  const tabs = compact
    ? NAV_TABS.filter((tab) => tab.term === "home" || tab.term === "library" || tab.term === "graph")
    : NAV_TABS;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 2, flex: "0 0 auto" }}>
      {tabs.map((tab) => {
        const active = isNavTabActive(pathname, tab);
        return (
          <Link
            key={tab.term}
            href={tab.href}
            style={{
              fontSize: 12,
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
          fontSize: 11,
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
