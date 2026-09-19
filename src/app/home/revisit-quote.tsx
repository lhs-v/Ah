// 회고 인용 블록 — G-3 3라운드: "관측 일지" 섹션 폐지, 일지의 회고 행을 우측 칼럼의
//   인용(quote) 블록으로 승격. 무제목 — 따옴표·이탤릭이 스스로 "과거의 내 밑줄"임을 말한다
//   (사용자: "각 블록이 스스로 서게"). 박스 금지(장면형) — 좌측 2px 중립 보더만.
//   선택은 서버(home-data 결정적 일자 시드) — 이 컴포넌트는 표시만(서버 컴포넌트).

import Link from "next/link";
import { withFrom } from "@/app/nav-back";

// home-data HomeHighlight의 부분집합(구 observation-log LogRevisit 계승).
export type RevisitItem = {
  highlightId: string;
  paperId: string;
  paperTitle: string;
  selectedText: string;
  page: number;
};

export default function RevisitQuote({ revisit }: { revisit: RevisitItem | null }) {
  if (!revisit) return null; // 하이라이트가 아직 없으면 블록 자체 미렌더(빈 껍데기 금지)
  const text = revisit.selectedText.length > 160 ? `${revisit.selectedText.slice(0, 159)}…` : revisit.selectedText;
  return (
    <figure style={{ margin: 0, borderLeft: "2px solid var(--border)", paddingLeft: 12, display: "flex", flexDirection: "column", gap: 6 }}>
      <blockquote style={{ margin: 0, fontSize: 13, lineHeight: 1.55, fontStyle: "italic", color: "var(--text)" }}>
        “{text}”
      </blockquote>
      <figcaption style={{ fontSize: 11, color: "var(--muted)" }}>
        <Link
          href={withFrom(`/papers/${revisit.paperId}#hl-${revisit.highlightId}`, "/")}
          style={{ color: "var(--muted)", textDecoration: "none" }}
        >
          — {revisit.paperTitle} · p.{revisit.page} →
        </Link>
      </figcaption>
      <Link href={withFrom("/review", "/")} style={{ color: "var(--link)", fontSize: 11, textDecoration: "none" }}>
        기억 회수에서 더 보기 →
      </Link>
    </figure>
  );
}
