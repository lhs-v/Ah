import "./globals.css";
// 개념 렌즈(/concepts) 정의 수식 렌더용 KaTeX CSS — 전역 1회 로드(E-3 §4).
import "katex/dist/katex.min.css";
import Nav from "./nav";
import CommandPalette from "./command-palette";
import { db } from "@/db/client";
import { loadOpsQueueCounts, opsBadgeTotal } from "@/ops/status-data";

// G-2b 표시명: 컨셉=관측소(스펙 §3) — 표시 문자열만 Paper Observatory, 저장소·경로·UA 등 비표시 명칭은 유지.
export const metadata = { title: "Paper Observatory" };
// nav 뱃지(W2-2, C2): 인용 확인 + 인박스 여정 + 큐레이터 제안(audit A97)(게재처 확정은 제외 — /status 카드만, §6.1) —
// /status 대기열과 같은 계산(loadOpsQueueCounts) 재사용(SSOT). 매 요청 최신값.
// 비용: 가벼운 count 1 + 여정 큐 1방(+pending group by) + venueId null 행 문자열 판정 1
// (수백 편 규모 — layout 매 렌더 허용 범위).
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const inboxCount = await loadOpsQueueCounts(db).then(opsBadgeTotal).catch(() => 0);
  return (
    <html lang="ko">
      <body>
        {/* 글로벌 내비(리더 페이지는 nav 내부에서 자가 숨김) + 전역 ⌘K 팔레트(E-3 §6) */}
        <Nav inboxCount={inboxCount} />
        {children}
        <CommandPalette />
      </body>
    </html>
  );
}
