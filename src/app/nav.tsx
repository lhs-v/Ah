"use client";

// 글로벌 내비(G-3 C) — 상단 고정 바 5칸: Home·Library·Graph·Explore·Inbox + 우측 ⌘K.
// 탭 목록은 nav-tabs.ts 단일 원천(슬림 변형 slim-nav.tsx와 공유), 라벨은 terms.ts(t) 소비.
// Explore는 /tasks·/concepts·/venues·/authors 어디서든 active(클릭 목적지=/tasks, Fields 기본 탭).
// (/status는 주목적 아님 — 내비 제외. 진입은 홈 상태 줄의 "운영 상태 →" 링크·⌘K "Status", /status/jobs는 /status 안의 링크·⌘K "Jobs". §10 · audit A96.)
// ⌘K 버튼은 커스텀 이벤트("palette:open")를 던져 CommandPalette가 연다(느슨한 결합).

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV_TABS, NAV_BAR_H, isNavTabActive } from "./nav-tabs";
import { t, tKo } from "./terms";
import { FS, FS_BADGE } from "@/app/home/home-scale";

export default function Nav({ inboxCount = 0 }: { inboxCount?: number }) {
  const pathname = usePathname();
  // 몰입 화면 예외는 리더 하나뿐(G-3 3라운드 — 사용자 "왜 그래프에서 nav 포맷이 바뀌나"):
  //   리더 /papers/[id]만 글로벌 바를 숨기고 슬림 바 안 SlimNavTabs가 인라인 대체한다.
  //   사유: 리더는 세로 공간이 본문 판독 면적에 직결되는 유일한 화면(규약 1의 "슬림 변형" 조항).
  //   지도 /graph는 일반 페이지와 같은 전역 바 — 캔버스 높이는 calc(100vh - NAV_BAR_H)로 확보.
  if (/^\/papers\/[^/]+$/.test(pathname)) return null;

  return (
    <nav
      style={{
        position: "sticky",
        top: 0,
        zIndex: 30,
        display: "flex",
        alignItems: "center",
        gap: 4,
        // 높이 고정(NAV_BAR_H) — 지도가 같은 상수로 캔버스 높이를 계산한다(자연 높이 드리프트 방지).
        height: NAV_BAR_H,
        boxSizing: "border-box",
        padding: "6px 12px",
        background: "var(--surface)",
        borderBottom: "1px solid var(--border)",
      }}
    >
      {NAV_TABS.map((l) => {
        const active = isNavTabActive(pathname, l);
        const showBadge = l.term === "inbox" && inboxCount > 0;
        return (
          <Link
            key={l.term}
            href={l.href}
            style={{
              fontSize: FS[0],
              padding: "4px 10px",
              borderRadius: 6,
              textDecoration: "none",
              color: active ? "var(--text)" : "var(--muted)",
              background: active ? "var(--border)" : "transparent",
              fontWeight: active ? 600 : 400,
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
            }}
          >
            {t(l.term)}
            {showBadge && (
              // 수치 = 인박스 여섯 흐름의 합(2026-10-04 인박스 스펙 H8 — layout이 loadInboxCounts·inboxTotal로 준다).
              //   흐름을 빼고 더하지 않는다: 뱃지·홈 판단 대기·/status 대기열·인박스 레일이 같은 수를 말한다.
              <span
                title={`${tKo("pending")} ${inboxCount}건 — ${tKo("inbox")}에서 처리`}
                aria-label={`${tKo("pending")} 총 ${inboxCount}건`}
                style={{
                  fontSize: FS_BADGE,
                  fontWeight: 600,
                  color: "var(--bg)",
                  background: "var(--accent-gold)",
                  borderRadius: 999,
                  padding: "0 6px",
                  lineHeight: "16px",
                  minWidth: 16,
                  textAlign: "center",
                }}
              >
                {inboxCount}
              </span>
            )}
          </Link>
        );
      })}
      <button
        onClick={() => window.dispatchEvent(new CustomEvent("palette:open"))}
        aria-label="커맨드 팔레트 열기 (Ctrl+K)"
        style={{
          marginLeft: "auto",
          minHeight: 32,
          fontSize: FS[0],
          padding: "4px 10px",
          borderRadius: 6,
          border: "1px solid var(--border)",
          background: "var(--bg)",
          color: "var(--muted)",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          gap: 6,
        }}
      >
        <span>검색</span>
        <kbd
          style={{
            fontSize: FS_BADGE,
            fontFamily: "inherit",
            border: "1px solid var(--border)",
            borderRadius: 4,
            padding: "0 4px",
            color: "var(--muted)",
          }}
        >
          ⌘K
        </kbd>
      </button>
    </nav>
  );
}
