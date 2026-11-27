"use client";

// 글로벌 내비(G-3 C) — 상단 고정 바 5칸: Home·Library·Graph·Explore·Inbox + 우측 유틸리티 자리(운영 상태 점).
// 탭 목록은 nav-tabs.ts 단일 원천(슬림 변형 slim-nav.tsx와 공유), 라벨은 terms.ts(t) 소비.
// Explore는 렌즈 7곳(/anchors·/tasks·/concepts·/benchmarks·/venues·/authors·/institutions) 어디서든 active(클릭 목적지=/concepts — 2026-10-20, 전엔 /tasks).
// (/status는 주목적 아님 — 탭이 아니다(G-3 결정 유지). 2026-10-20: 우측 유틸리티 자리의 상태 점이 /status로 간다(NN/g utility
//  navigation — 자주 하는 일은 탭, 운영 상태는 바 끝 작은 자리). /status/jobs는 /status 안의 링크·⌘K "Jobs". §10 · audit A96.)
// 상태 점 = 홈 경보 줄과 같은 판단(nav-status.ts navStatusOf ← loadHomeAlert) — layout이 값만 props로 준다(이 파일은 클라라
//   로더를 import하지 않는다). 옛 "검색 ⌘K" 버튼은 뺐다(2026-10-20) — ⌘K/Ctrl+K 단축키와 "palette:open" 이벤트(리더 슬림 바의
//   ⌘K 버튼)는 command-palette.tsx에 그대로다.
// 좁은 폭(2026-11-27 — WCAG 1.4.10 Reflow): 바는 페이지를 넓히지 않는다. 탭 다섯은 .gnav-tabs 한 줄에 두어 남는 폭만 쓰고(모자라면 바 안에서
//   가로로 밀린다), 600 아래에서는 간격을 줄이고 운영 상태는 점만 보인다(낱말은 aria-label·title에 그대로). 여백·간격은 globals.css .gnav-* 한 자리.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV_TABS, NAV_BAR_H, isNavTabActive } from "./nav-tabs";
import type { NavStatusTone } from "./nav-status";
import { t, tKo } from "./terms";
import { CHIP_MIN_H, DOT_D, FS, FS_BADGE, GAP, RADIUS } from "@/app/home/home-scale";

/** 점 색 — 기존 변수만(홈 경보 줄: action=--err · info=--accent-gold, 정상=--ok). */
const TONE_COLOR: Record<NavStatusTone, string> = { ok: "var(--ok)", warn: "var(--accent-gold)", bad: "var(--err)" };

export default function Nav({
  inboxCount = 0,
  statusTone,
  statusText,
}: {
  inboxCount?: number;
  // 기본값을 두지 않는다 — "이상 없음" 문구의 원천은 nav-status.ts NAV_STATUS_OK 한 곳(이 파일은 클라라 그 값을 import하지 않는다).
  statusTone: NavStatusTone;
  statusText: string;
}) {
  const pathname = usePathname();
  // 몰입 화면 예외는 리더 하나뿐(G-3 3라운드 — 사용자 "왜 그래프에서 nav 포맷이 바뀌나"):
  //   리더 /papers/[id]만 글로벌 바를 숨기고 슬림 바 안 SlimNavTabs가 인라인 대체한다.
  //   사유: 리더는 세로 공간이 본문 판독 면적에 직결되는 유일한 화면(규약 1의 "슬림 변형" 조항).
  //   지도 /graph는 일반 페이지와 같은 전역 바 — 캔버스 높이는 calc(100vh - NAV_BAR_H)로 확보.
  if (/^\/papers\/[^/]+$/.test(pathname)) return null;

  return (
    <nav
      className="gnav"
      style={{
        position: "sticky",
        top: 0,
        zIndex: 30,
        display: "flex",
        alignItems: "center",
        gap: 4,
        // 높이 고정(NAV_BAR_H) — 지도가 같은 상수로 캔버스 높이를 계산한다(자연 높이 드리프트 방지). 여백은 .gnav(좁은 폭에서 줄어든다).
        height: NAV_BAR_H,
        boxSizing: "border-box",
        background: "var(--surface)",
        borderBottom: "1px solid var(--border)",
      }}
    >
      <div className="gnav-tabs">
      {NAV_TABS.map((l) => {
        const active = isNavTabActive(pathname, l);
        const showBadge = l.term === "inbox" && inboxCount > 0;
        return (
          <Link
            key={l.term}
            href={l.href}
            className="gnav-tab"
            style={{
              fontSize: FS[0],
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
      </div>
      {/* 유틸리티 자리 — 운영 상태 점(색) + 낱말(색만으로 말하지 않는다). 경보 문구는 title(호버)과 접근 이름에.
          접근 이름은 보이는 낱말로 시작한다(WCAG 2.5.3 label in name — 음성 명령 "운영 상태 클릭"이 닿게). */}
      <Link
        href="/status"
        className="gnav-status"
        data-status-tone={statusTone}
        title={statusText}
        aria-label={`${tKo("status")} — ${statusText}`}
        style={{
          marginLeft: "auto",
          minHeight: CHIP_MIN_H,
          fontSize: FS[0],
          padding: `0 ${GAP.inner}px`,
          borderRadius: RADIUS,
          textDecoration: "none",
          color: "var(--muted)",
          display: "flex",
          alignItems: "center",
          gap: GAP.inner,
          whiteSpace: "nowrap",
        }}
      >
        <span
          aria-hidden
          style={{ width: DOT_D, height: DOT_D, borderRadius: DOT_D / 2, background: TONE_COLOR[statusTone], flex: "0 0 auto" }}
        />
        <span className="gnav-status-label">{tKo("status")}</span>
      </Link>
    </nav>
  );
}
