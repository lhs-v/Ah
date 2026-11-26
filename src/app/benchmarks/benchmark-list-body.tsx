import RowLink from "@/app/row-link";
import type { BenchmarkListItem } from "@/classify/lens-queries";
import { ListHead, ShareBar, lensRow, sortColumns, type LensNarrow, type SectionView } from "@/app/anchor-sections";
import { AnchorDistList, AnchorDot, listShare, type DistAnchor, type DistKey } from "@/app/anchor-dist";
import { FS } from "@/app/home/home-scale";

// /benchmarks 본문(앵커 분포 레일 2단계 · 목록 UX 2026-10-01) — page.tsx가 async라 동기 본문으로 내렸다(렌더 테스트 경계).
// 열 = 주 앵커 색점 · 이름 · 편수 · 앵커 비율 막대 · 연도(링크 논문 최근 게재 연도) · 대표작. 편수·앵커·연도 열 머리가 정렬 링크다.
// 0편 벤치마크는 분포 밖(dominantKey null — 로더) — "전체"에만 서고 칩·필터에 세지 않으며 막대 칸은 "—"(/venues 미게재 행과 같다).

const BASE = "/benchmarks";
const muted: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)" };
const ellipsis: React.CSSProperties = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 };
const ROW_COLUMNS = "9px minmax(0, 1.3fr) 40px 72px 44px minmax(0, 2fr)";
/** 좁은 칸(600 아래 — 460 폴드 커버) — 앵커 막대·연도를 접고 이름 칸을 넓힌다(대표작 칸은 남긴다). 감싸는 칸은 anchor-dist.tsx .lens-rows. */
const NARROW: LensNarrow = { cols: "9px minmax(0, 1.6fr) 40px minmax(0, 1fr)", hide: [4, 5] };
const ROW_LENS = lensRow(ROW_COLUMNS, NARROW);
const ROW_PAD_X = "0.4rem";

const keyOf = (b: BenchmarkListItem): DistKey => ({
  name: b.name, papers: b.count, year: b.lastYear, anchorShare: listShare(b), dominantKey: b.dominantKey,
});

export function BenchmarkListBody({ list, anchors, view }: { list: BenchmarkListItem[]; anchors: readonly DistAnchor[]; view: SectionView }) {
  if (list.length === 0) return <p style={{ color: "var(--muted)" }}>아직 실체화된 벤치마크가 없습니다.</p>;
  const used = list.filter((b) => b.count > 0).length;
  const c = sortColumns(view, anchors);
  return (
    <AnchorDistList
      basePath={BASE}
      view={view}
      anchors={anchors}
      items={list}
      get={keyOf}
      stats={[{ label: "벤치마크", value: list.length }, { label: "사용", value: used }, { label: "0편", value: list.length - used }]}
      head={
        <ListHead
          basePath={BASE}
          view={view}
          columns={ROW_COLUMNS}
          narrow={NARROW}
          padding={`0 ${ROW_PAD_X}`}
          cells={[{ label: "", ariaLabel: "주 앵커" }, { label: "이름" }, c.papers, c.anchor, c.year, { label: "대표작", align: "right" }]}
        />
      }
      render={(b) => (
        <RowLink href={`/benchmarks/${b.slug}`} style={{ textDecoration: "none", color: "inherit", display: "block" }}>
          <div
            className={ROW_LENS.className}
            style={{
              ...ROW_LENS.style, alignItems: "baseline", columnGap: 10,
              padding: `0.45rem ${ROW_PAD_X}`, borderBottom: "1px solid var(--border)",
            }}
          >
            <AnchorDot dominantKey={b.dominantKey} anchors={anchors} />
            <span style={{ ...ellipsis, fontSize: FS[0], fontWeight: 500, color: "var(--text)" }} title={b.name}>{b.name}</span>
            <span style={{ ...muted, textAlign: "right" }}>{b.count}편</span>
            {b.dominantKey == null ? <span style={muted}>—</span> : <ShareBar share={listShare(b)} anchors={anchors} />}
            <span style={{ ...muted, fontVariantNumeric: "tabular-nums" }}>{b.lastYear ?? "—"}</span>
            <span style={{ ...ellipsis, ...muted, textAlign: "right" }} title={b.topTitle ?? undefined}>
              {b.topTitle ?? ""}
            </span>
          </div>
        </RowLink>
      )}
    />
  );
}
