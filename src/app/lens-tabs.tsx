// Explore 렌즈 허브 탭(G-3 E) — 라우트 이동 없이 기존 4렌즈(/tasks·/concepts·/venues·/authors)
// 상단에 공용 배치. nav의 Explore 1칸이 정면 진입로(규약 2)이고, 이 탭이 렌즈 간 인접 전환을
// 담당한다 — /authors가 이로써 정면 거처를 얻는다(구: 서재 보조 링크뿐인 막다른 표).
// 라벨은 terms.ts(t) 소비·현재 탭 강조. 서버 컴포넌트(현재 렌즈는 각 페이지가 알아 prop으로 받음).

import Link from "next/link";
import { t, type TermKey } from "./terms";

export type LensKey = "fields" | "concepts" | "venues" | "authors";

const LENSES: { term: LensKey & TermKey; href: string }[] = [
  { term: "fields", href: "/tasks" },
  { term: "concepts", href: "/concepts" },
  { term: "venues", href: "/venues" },
  { term: "authors", href: "/authors" },
];

export default function LensTabs({ current }: { current: LensKey }) {
  return (
    <nav aria-label="Explore 렌즈" style={{ display: "flex", alignItems: "center", gap: 4, marginBottom: 10 }}>
      {LENSES.map((l) => {
        const active = l.term === current;
        return (
          <Link
            key={l.term}
            href={l.href}
            aria-current={active ? "page" : undefined}
            style={{
              fontSize: 12,
              padding: "3px 10px",
              borderRadius: 6,
              textDecoration: "none",
              color: active ? "var(--text)" : "var(--muted)",
              background: active ? "var(--border)" : "transparent",
              fontWeight: active ? 600 : 400,
              whiteSpace: "nowrap",
            }}
          >
            {t(l.term)}
          </Link>
        );
      })}
    </nav>
  );
}
