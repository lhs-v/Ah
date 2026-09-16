// /authors "프로필 저자(서재 3편+) N명" 표(저자 스펙 §9) — 페이지에서 분리한 순수 렌더 컴포넌트(렌더 테스트 경계).
// 첫 소진(30명×4회 수동 분할 — 스펙 §12)의 진행이 여기서 보인다: 배지(미검증→확인됨/교정됨/모호)·마지막 갱신·
// "● 갱신 요청됨" 점·"3회 실패". 행 문법은 위 Top 10 AuthorTable(page.tsx)과 같은 table 13px.

import Link from "next/link";
import type { AuthorListItem } from "@/classify/lens-queries";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { withFrom } from "@/app/nav-back";
import { fmtAbs } from "@/app/format-time";
import { identityBadge } from "@/app/authors/author-labels";

export function ProfileAuthorTable({ rows }: { rows: AuthorListItem[] }) {
  if (rows.length === 0) {
    return <p style={{ fontSize: 13, color: "var(--muted)", margin: 0 }}>아직 서재 3편+ 저자가 없습니다.</p>;
  }
  return (
    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
      <thead>
        <tr style={{ color: "var(--muted)", textAlign: "left", borderBottom: "1px solid var(--border)" }}>
          <th style={{ padding: "4px 8px" }}>이름</th>
          <th style={{ padding: "4px 8px", textAlign: "right" }}>편수</th>
          <th style={{ padding: "4px 8px", textAlign: "right" }}>h</th>
          <th style={{ padding: "4px 8px" }}>정체성</th>
          <th style={{ padding: "4px 8px" }}>마지막 갱신</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.authorId} style={{ borderBottom: "1px solid var(--border)" }}>
            <td style={{ padding: "4px 8px" }}>
              <Link href={withFrom(ENTITY_PAGE_HREF.author(r.slug), "/authors")} style={{ color: "var(--text)" }}>{r.name}</Link>
            </td>
            <td style={{ padding: "4px 8px", textAlign: "right" }}>{r.libraryPaperCount}</td>
            <td style={{ padding: "4px 8px", textAlign: "right", color: "var(--muted)" }}>{r.hIndex ?? "—"}</td>
            <td style={{ padding: "4px 8px", color: "var(--muted)" }}>
              {identityBadge(r.identityVerdict)}
              {r.verifyAttempts >= 3 && <span style={{ marginLeft: 6, color: "var(--err)" }}>3회 실패</span>}
            </td>
            <td style={{ padding: "4px 8px", color: "var(--muted)" }}>
              {r.lastReviewedAt ? fmtAbs(r.lastReviewedAt) : "—"}
              {r.refreshRequestedAt && <span style={{ marginLeft: 6, color: "var(--accent-teal)" }}>● 갱신 요청됨</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
