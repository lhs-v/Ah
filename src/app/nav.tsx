"use client";

// 글로벌 내비(스펙 §6) — 상단 고정 바: 홈·서재·지도·분야·개념·출처·인박스 + 우측 ⌘K 힌트.
// (/status는 주목적 아님 — 내비 제외, 홈 하단·⌘K로만 진입. §10.)
// 현재 경로 활성(usePathname). 리더 페이지(papers/[id])는 몰입 보존 위해 숨김(기존 슬림 바와 중복 회피).
// ⌘K 버튼은 커스텀 이벤트("palette:open")를 던져 CommandPalette가 연다(느슨한 결합).

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS: { href: string; label: string }[] = [
  { href: "/", label: "홈" },
  { href: "/library", label: "서재" },
  { href: "/graph", label: "지도" },
  { href: "/tasks", label: "분야" },
  { href: "/concepts", label: "개념" },
  { href: "/venues", label: "출처" },
  { href: "/inbox", label: "인박스" },
];

/** 경로가 링크에 해당하는지(홈은 정확히 "/", 그 외는 prefix). */
function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function Nav({ inboxCount = 0 }: { inboxCount?: number }) {
  const pathname = usePathname();
  // 몰입 보존으로 글로벌 바를 숨기는 전체 화면 뷰:
  //  ① 리더 /papers/[id] — 기존 슬림 바가 대신.
  //  ② 지도 /graph — 자체 헤더(← 서재)가 대신하고, ForceGraph 캔버스가 뷰포트 전체를 채운다
  //     (내비가 세로 공간을 먹으면 캔버스가 뷰포트를 넘어 스크롤됨 — 리더와 동일한 전체 화면 예외).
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
      {LINKS.map((l) => {
        const active = isActive(pathname, l.href);
        const showBadge = l.href === "/inbox" && inboxCount > 0;
        return (
          <Link
            key={l.href}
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
            {l.label}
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
