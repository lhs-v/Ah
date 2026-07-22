"use client";

// 글로벌 내비(G-3 C) — 상단 고정 바 5칸: Home·Library·Graph·Explore·Inbox + 우측 ⌘K.
// 탭 목록은 nav-tabs.ts 단일 원천(슬림 변형 slim-nav.tsx와 공유), 라벨은 terms.ts(t) 소비.
// Explore는 /tasks·/concepts·/venues·/authors 어디서든 active(클릭 목적지=/tasks, Fields 기본 탭).
// (/status는 주목적 아님 — 내비 제외, ⌘K·홈 관측 일지로 진입. §10.)
// ⌘K 버튼은 커스텀 이벤트("palette:open")를 던져 CommandPalette가 연다(느슨한 결합).

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV_TABS, isNavTabActive } from "./nav-tabs";
import { t } from "./terms";

export default function Nav({ inboxCount = 0 }: { inboxCount?: number }) {
  const pathname = usePathname();
  // 몰입 화면에서 글로벌 바를 숨긴다(이중 표시 방지) — 단 "상시"(규약 1)는 유지된다:
  //  ① 리더 /papers/[id] — 슬림 바 안 SlimNavTabs(compact)가 같은 목록을 인라인 제공.
  //  ② 지도 /graph — 헤더 행 안 SlimNavTabs가 제공(ForceGraph 캔버스가 뷰포트 전체를 채우는
  //     전체 화면 예외 — 내비가 세로 공간을 먹으면 캔버스가 뷰포트를 넘어 스크롤됨).
  if (/^\/papers\/[^/]+$/.test(pathname)) return null;
  if (pathname === "/graph") return null;

  return (
    <nav
      style={{
        position: "sticky",
        top: 0,
        zIndex: 30,
        display: "flex",
        alignItems: "center",
        gap: 4,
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
              fontSize: 13,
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
              // W2-2: 수치 = 트리아지 3덱 합산(인용 확인+분류 인박스+출처 확정) — 총량을 속이지 않는다.
              //   목적지는 인박스 유지(클릭 후 남은 덱은 빈 상태의 "다음 대기열 →" 순환이 잇는다).
              <span
                title="인용 확인 + 분류 인박스 + 출처 확정 대기 합계"
                aria-label={`운영 대기 총 ${inboxCount}건`}
                style={{
                  fontSize: 11,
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
          fontSize: 12,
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
            fontSize: 11,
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
