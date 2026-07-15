import "./globals.css";
// 개념 렌즈(/concepts) 정의 수식 렌더용 KaTeX CSS — 전역 1회 로드(E-3 §4).
import "katex/dist/katex.min.css";
import Nav from "./nav";
import CommandPalette from "./command-palette";

export const metadata = { title: "Paper Wiki" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body>
        {/* 글로벌 내비(리더 페이지는 nav 내부에서 자가 숨김) + 전역 ⌘K 팔레트(E-3 §6) */}
        <Nav />
        {children}
        <CommandPalette />
      </body>
    </html>
  );
}
