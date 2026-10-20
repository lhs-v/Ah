// Explore 렌즈 허브 탭(G-3 E) — 라우트 이동 없이 기존 4렌즈(/tasks·/concepts·/venues·/authors)
// 상단에 공용 배치. nav의 Explore 1칸이 정면 진입로(규약 2)이고, 이 탭이 렌즈 간 인접 전환을
// 담당한다 — /authors가 이로써 정면 거처를 얻는다(구: 서재 보조 링크뿐인 막다른 표).
// 감사 B5 A112(사용자 판정 2026-09-25 "렌즈 탭 6칸"): /benchmarks·/institutions도 렌즈에 넣는다 — 전엔 탭 밖이라
//   /benchmarks 목록은 ⌘K로만 닿았고, 두 페이지에서 다른 렌즈로 옮겨 갈 길이 없었다.
// 2026-10-20(사용자 결정 "추천대로"): 첫 칸 = 앵커(/anchors) — 사용자의 중심이 앵커·개념이라 앵커 공간이 Explore의 한 칸이 된다
//   (전엔 지도·⌘K로만 닿았다). 7칸.
// 라벨은 terms.ts(t) 소비·현재 탭 강조. 서버 컴포넌트(현재 렌즈는 각 페이지가 알아 prop으로 받음).

import Link from "next/link";
import { t, type TermKey } from "./terms";
import { FS } from "@/app/home/home-scale";

export type LensKey = "anchors" | "fields" | "concepts" | "benchmarks" | "venues" | "authors" | "institutions";

export const LENSES: { term: LensKey & TermKey; href: string }[] = [
  { term: "anchors", href: "/anchors" },
  { term: "fields", href: "/tasks" },
  { term: "concepts", href: "/concepts" },
  { term: "benchmarks", href: "/benchmarks" },
  { term: "venues", href: "/venues" },
  { term: "authors", href: "/authors" },
  { term: "institutions", href: "/institutions" },
];

export default function LensTabs({ current }: { current: LensKey }) {
  return (
    <nav aria-label="Explore 렌즈" style={{ display: "flex", alignItems: "center", gap: 4, marginBottom: 10, flexWrap: "wrap" }}>
      {LENSES.map((l) => {
        const active = l.term === current;
        return (
          <Link
            key={l.term}
            href={l.href}
            aria-current={active ? "page" : undefined}
            style={{
              fontSize: FS[0],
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
