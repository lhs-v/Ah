// /authors 목록 아래 Top 10 절 — 페이지에서 분리한 순수 렌더 컴포넌트(렌더 테스트 경계 — page.tsx는 async).
// 레일 필터(?anchor=)를 따른다(감사 잔여): 필터가 없으면 "전역 Top 10", 있으면 "Top 10 · <앵커명>"이고 행은 페이지가
// topAuthors(dominantAnchor = view.anchor)로 좁혀 넘긴다 — 위 목록과 같은 술어(주 앵커)라 목록에 남은 저자는 이 모집단에 든다.
// 질문은 목록과 다르다("누가 많이 썼나" — 3편 문턱 없음·총 인용·미정규화 칸). 좁힌 결과가 0명이면 빈 표 대신 한 줄.
// 앵커 목록 밖 키(삭제 직후 딥링크 등)는 절을 세우지 않는다 — 같은 술어라 모집단이 늘 0명이고, 위 목록(AnchorDistList)이 이미
// "해당 앵커가 주 앵커인 항목이 없습니다"라고 말한다(같은 말을 두 번 하지 않는다).

import RowLink from "@/app/row-link";
import type { TopAuthorRow } from "@/graph/top-authors";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { withFrom } from "@/app/nav-back";
import { identityBadge } from "@/app/authors/author-labels";
import { sectionHref, type SectionView } from "@/app/anchor-sections";
import type { DistAnchor } from "@/app/anchor-dist";
import { FS, FS_BADGE } from "@/app/home/home-scale";

const BASE = "/authors";

function AuthorTable({ rows, selfPath }: { rows: TopAuthorRow[]; selfPath: string }) {
  return (
    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: FS[0] }}>
      <thead>
        <tr style={{ color: "var(--muted)", textAlign: "left", borderBottom: "1px solid var(--border)" }}>
          <th style={{ padding: "4px 8px", width: 32 }}>#</th>
          <th style={{ padding: "4px 8px" }}>이름</th>
          <th style={{ padding: "4px 8px", textAlign: "right" }}>논문 수</th>
          <th style={{ padding: "4px 8px", textAlign: "right" }}>h-index</th>
          <th style={{ padding: "4px 8px", textAlign: "right" }}>총 인용</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={row.authorId} style={{ borderBottom: "1px solid var(--border)" }}>
            <td style={{ padding: "4px 8px", color: "var(--muted)" }}>{i + 1}</td>
            <td style={{ padding: "4px 8px" }}>
              {/* 저자 사이클 T7: 구 W1-A5 서재 검색(/library?q=) 탈출을 저자 상세(/authors/[slug])로 — 서재 검색
                  링크는 상세 헤더가 가진다. ?from=지금 보기(필터 포함)로 백링크가 여기로 복귀(W2-1 규약). */}
              <RowLink href={withFrom(ENTITY_PAGE_HREF.author(row.slug), selfPath)} style={{ color: "var(--text)" }}>
                {row.name}
              </RowLink>
              {!row.s2AuthorId && (
                <span style={{ marginLeft: 6, fontSize: FS_BADGE, color: "var(--muted)" }}>미정규화</span>
              )}
              {row.identityVerdict != null && (
                <span style={{ marginLeft: 6, fontSize: FS_BADGE, color: "var(--muted)" }}>{identityBadge(row.identityVerdict)}</span>
              )}
            </td>
            <td style={{ padding: "4px 8px", textAlign: "right" }}>{row.papers}</td>
            <td style={{ padding: "4px 8px", textAlign: "right", color: "var(--muted)" }}>
              {row.hIndex ?? "—"}
            </td>
            <td style={{ padding: "4px 8px", textAlign: "right", color: "var(--muted)" }}>
              {row.citationCount != null ? row.citationCount.toLocaleString() : "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 필터 키 → 표시명(앵커 · 잔여). 앵커 목록 밖 키는 null(절을 숨긴다 — 머리주석). */
function anchorLabel(key: string, anchors: readonly DistAnchor[]): string | null {
  if (key === RESIDUAL_ANCHOR.key) return RESIDUAL_ANCHOR.name;
  return anchors.find((a) => a.id === key)?.name ?? null;
}

export function TopAuthorsSection({ rows, view, anchors }: { rows: TopAuthorRow[]; view: SectionView; anchors: readonly DistAnchor[] }) {
  const label = view.anchor == null ? null : anchorLabel(view.anchor, anchors);
  if (view.anchor != null && label == null) return null; // 모르는 키 — 목록의 0건 안내 한 번으로 족하다
  return (
    <section style={{ margin: "2rem 0" }}>
      <h2 style={{ fontSize: FS[1], marginBottom: 8 }}>{label == null ? "전역 Top 10" : `Top 10 · ${label}`}</h2>
      {label != null && rows.length === 0 ? (
        <p style={{ fontSize: FS[0], marginTop: 0, color: "var(--muted)" }}>주 앵커가 {label}인 저자가 없습니다.</p>
      ) : (
        <>
          <p style={{ fontSize: FS[0], marginTop: 0, color: "var(--muted)" }}>
            {label == null
              ? "코퍼스 내 논문 수 기준 상위 10 저자 · 동률은 총 인용 수 우선"
              : `주 앵커가 ${label}인 저자(3편 미만 포함) 중 코퍼스 내 논문 수 기준 상위 10 · 동률은 총 인용 수 우선`}
          </p>
          <AuthorTable rows={rows} selfPath={sectionHref(BASE, view, {})} />
        </>
      )}
    </section>
  );
}
