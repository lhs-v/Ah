import "./globals.css";
// 개념 렌즈(/concepts) 정의 수식 렌더용 KaTeX CSS — 전역 1회 로드(E-3 §4).
import "katex/dist/katex.min.css";
import Nav from "./nav";
import CommandPalette from "./command-palette";
import { db } from "@/db/client";
import { inboxPendingCount } from "./inbox/inbox-data";

export const metadata = { title: "Paper Wiki" };
// 인박스 뱃지(pending 총계)를 서버에서 조회해 Nav에 주입 — 매 요청 최신값(E-4 Task 1).
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const inboxCount = await inboxPendingCount(db).catch(() => 0);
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
