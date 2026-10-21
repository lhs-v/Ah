// 서재 밖 논문 표의 칸 두 개(감사 B5 A107 — 막다른 행 해소). 페이지(async·DB)에서 떼어 정적 렌더 테스트 경계로 둔다.
// 2026-10-21 추천 2묶음 C — 옛 /gaps 화면이 /recommend "원천별 보기"로 흡수되며 src/app/gaps/에서 옮겨 왔다(근거 논문 링크의 ?from도 /recommend).
//   GapTitle: 제목 → 외부 원문(arXiv 우선·없으면 S2, 새 탭). 식별자가 없으면 글자만.
//   GapEvidence: "N편" → <details>로 펼쳐 이 문헌을 인용한(인용받은) 내 서재 논문 링크(?from=/recommend). 서버 전용(JS 없음).
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { externalPaperUrl } from "@/app/display-helpers";
import { clampInline } from "@/app/ui";
import { FS } from "@/app/home/home-scale";

export function GapTitle({ title, year, arxivId, s2Id }: { title: string | null; year: number | null; arxivId: string | null; s2Id: string | null }) {
  const href = externalPaperUrl({ arxivId, s2Id });
  const text = title ?? "(제목 없음)";
  return (
    <span style={{ color: "var(--text)", display: "block", ...clampInline }} title={title ?? undefined}>
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" style={{ color: "var(--link)", textDecoration: "none" }}>{text}</a>
      ) : text}
      {year != null && <span style={{ color: "var(--muted)", marginLeft: 4 }}>({year})</span>}
    </span>
  );
}

export function GapEvidence({ papers }: { papers: { id: string; title: string | null }[] }) {
  if (papers.length === 0) return <span style={{ color: "var(--accent-teal)" }}>0편</span>;
  return (
    <details>
      <summary style={{ cursor: "pointer", color: "var(--accent-teal)" }}>{papers.length}편</summary>
      <ul style={{ margin: "4px 0 0", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 2 }}>
        {papers.map((p) => (
          <li key={p.id} style={{ ...clampInline, maxWidth: 260 }}>
            <Link href={withFrom(`/papers/${p.id}`, "/recommend")} style={{ color: "var(--link)", textDecoration: "none", fontSize: FS[0] }} title={p.title ?? undefined}>
              {p.title ?? "(제목 없음)"}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
