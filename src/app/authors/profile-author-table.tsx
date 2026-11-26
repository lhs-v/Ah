// /authors "프로필 저자(서재 3편+)" 목록(저자 스펙 §9 → 앵커 분포 레일 2단계) — 페이지에서 분리한 순수 렌더 컴포넌트(렌더 테스트 경계).
// 첫 소진(30명×4회 수동 분할 — 스펙 §12)의 진행이 여기서 보인다: 배지(미검증→확인됨/교정됨/모호)·마지막 갱신·
// "● 갱신 요청됨" 점·"3회 실패". grid 행(role table·row·cell) — 열 머리는 레일 목록 공용 ListHead(정렬 링크 — semantic: role="table" 안이라 row·columnheader·aria-sort).
// 표 구조는 온전히 맞춘다(감사 잔여): table 직계 = row뿐, row 직계 = columnheader|cell뿐(8칸 = 8열), 이름 없는 칸 없음 —
// "주 앵커" 열의 색점은 labelled(role="img"·aria-label)로 칸 값이 읽힌다. 다른 렌즈 목록(기관·벤치마크·출처)은 표 역할이 없다.
// 칸 = 주 앵커 색점 · 이름 · 편수 · 앵커 비율 막대 · 연도(링크 논문 최근 게재 연도) · h · 정체성 · 마지막 갱신(목록 UX 2026-10-01).
// 구 앵커별 Top 저자 블록(top-authors byAnchor)은 이 목록의 레일(?anchor=)·앵커 열 정렬(?sort=anchor)이 대신한다.

import RowLink from "@/app/row-link";
import type { AuthorListItem } from "@/classify/lens-queries";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { withFrom } from "@/app/nav-back";
import { fmtAbs } from "@/app/format-time";
import { identityBadge } from "@/app/authors/author-labels";
import { ListHead, ShareBar, sectionHref, sortColumns, type SectionView } from "@/app/anchor-sections";
import { AnchorDistList, AnchorDot, listShare, type DistAnchor, type DistKey } from "@/app/anchor-dist";
import { FS } from "@/app/home/home-scale";

const BASE = "/authors";
const COLUMNS = "9px minmax(0, 1.4fr) 40px 72px 44px 36px minmax(0, 1fr) minmax(0, 1.3fr)";
const cell: React.CSSProperties = { padding: "4px 0", minWidth: 0 };
const muted: React.CSSProperties = { color: "var(--muted)" };

const keyOf = (r: AuthorListItem): DistKey => ({
  name: r.name, papers: r.libraryPaperCount, year: r.lastYear, anchorShare: listShare(r), dominantKey: r.dominantKey,
});

function Head({ view, anchors }: { view: SectionView; anchors: readonly DistAnchor[] }) {
  const c = sortColumns(view, anchors);
  return (
    <ListHead
      basePath={BASE}
      view={view}
      columns={COLUMNS}
      padding="0 8px"
      gap={8}
      semantic
      cells={[
        { label: "", ariaLabel: "주 앵커" }, { label: "이름" }, c.papers, c.anchor, c.year,
        { label: "h", align: "right" }, { label: "정체성" }, { label: "마지막 갱신" },
      ]}
    />
  );
}

function Row({ r, anchors, selfPath }: { r: AuthorListItem; anchors: readonly DistAnchor[]; selfPath: string }) {
  return (
    <div role="row" style={{ display: "grid", gridTemplateColumns: COLUMNS, columnGap: 8, alignItems: "baseline", fontSize: FS[0], borderBottom: "1px solid var(--border)", padding: "0 8px" }}>
      <span role="cell" style={{ display: "flex", alignSelf: "center" }}>
        <AnchorDot dominantKey={r.dominantKey} anchors={anchors} labelled />
      </span>
      <span role="cell" style={{ ...cell, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        <RowLink href={withFrom(ENTITY_PAGE_HREF.author(r.slug), selfPath)} style={{ color: "var(--text)" }}>{r.name}</RowLink>
      </span>
      <span role="cell" style={{ ...cell, textAlign: "right" }}>{r.libraryPaperCount}</span>
      <span role="cell" style={{ display: "flex", alignSelf: "center" }}>
        <ShareBar share={listShare(r)} anchors={anchors} />
      </span>
      <span role="cell" style={{ ...cell, ...muted, fontVariantNumeric: "tabular-nums" }}>{r.lastYear ?? "—"}</span>
      <span role="cell" style={{ ...cell, textAlign: "right", ...muted }}>{r.hIndex ?? "—"}</span>
      <span role="cell" style={{ ...cell, ...muted }}>
        {identityBadge(r.identityVerdict)}
        {r.verifyAttempts >= 3 && <span style={{ marginLeft: 6, color: "var(--err)" }}>3회 실패</span>}
      </span>
      <span role="cell" style={{ ...cell, ...muted }}>
        {r.lastReviewedAt ? fmtAbs(r.lastReviewedAt) : "—"}
        {r.refreshRequestedAt && <span style={{ marginLeft: 6, color: "var(--accent-teal)" }}>● 갱신 요청됨</span>}
      </span>
    </div>
  );
}

/** 프로필 저자 목록 + 앵커 분포 레일. after = 목록 아래(레일 본문 안) — 페이지가 전역 Top 10 표를 넣는다. */
export function ProfileAuthorTable(props: { rows: AuthorListItem[]; anchors: readonly DistAnchor[]; view: SectionView; after?: React.ReactNode }) {
  const { rows, anchors, view, after } = props;
  if (rows.length === 0) {
    return (
      <>
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>아직 서재 3편+ 저자가 없습니다.</p>
        {after}
      </>
    );
  }
  const selfPath = sectionHref(BASE, view, {});
  const verified = rows.filter((r) => r.identityVerdict != null).length;
  return (
    <AnchorDistList
      basePath={BASE}
      view={view}
      anchors={anchors}
      items={rows}
      get={keyOf}
      stats={[{ label: "프로필 저자", value: rows.length }, { label: "검증", value: verified }, { label: "확인 전", value: rows.length - verified }]}
      head={<Head view={view} anchors={anchors} />}
      tableLabel="프로필 저자"
      render={(r) => <Row r={r} anchors={anchors} selfPath={selfPath} />}
      after={after}
    />
  );
}
