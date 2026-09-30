import Link from "next/link";
import type { BenchmarkListItem } from "@/classify/lens-queries";
import { ShareBar, type SectionView } from "@/app/anchor-sections";
import { AnchorDistList, AnchorDot, listShare, type DistAnchor, type DistKey } from "@/app/anchor-dist";

// /benchmarks 본문(앵커 분포 레일 2단계) — page.tsx가 async라 동기 본문으로 내렸다(렌더 테스트 경계).
// 행 = 주 앵커 색점 · 이름 · 편수 · 앵커 비율 막대 · 대표작(기존 행 문법에 점·막대만 더함).
// 0편 벤치마크는 분포 밖(dominantKey null — 로더) — "전체"에만 서고 칩·필터에 세지 않으며 막대 칸은 "—"(/venues 미게재 행과 같다).

const BASE = "/benchmarks";
const ellipsis: React.CSSProperties = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 };
const ROW_COLUMNS = "9px minmax(0, 1.3fr) 40px 72px minmax(0, 2fr)";

const keyOf = (b: BenchmarkListItem): DistKey => ({
  name: b.name, papers: b.count, year: b.lastYear, anchorShare: listShare(b), dominantKey: b.dominantKey,
});

export function BenchmarkListBody({ list, anchors, view }: { list: BenchmarkListItem[]; anchors: readonly DistAnchor[]; view: SectionView }) {
  if (list.length === 0) return <p style={{ color: "var(--muted)" }}>아직 실체화된 벤치마크가 없습니다.</p>;
  const used = list.filter((b) => b.count > 0).length;
  return (
    <AnchorDistList
      basePath={BASE}
      view={view}
      anchors={anchors}
      items={list}
      get={keyOf}
      summary={[`벤치마크 ${list.length}`, `사용 ${used}`, `0편 ${list.length - used}`]}
      render={(b) => (
        <Link href={`/benchmarks/${b.slug}`} style={{ textDecoration: "none", color: "inherit", display: "block" }}>
          <div
            style={{
              display: "grid", gridTemplateColumns: ROW_COLUMNS, alignItems: "baseline", columnGap: 10,
              padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)",
            }}
          >
            <AnchorDot dominantKey={b.dominantKey} anchors={anchors} />
            <span style={{ ...ellipsis, fontSize: 14, fontWeight: 500, color: "var(--text)" }} title={b.name}>{b.name}</span>
            <span style={{ fontSize: 12, color: "var(--muted)", textAlign: "right" }}>{b.count}편</span>
            {b.dominantKey == null ? <span style={{ fontSize: 12, color: "var(--muted)" }}>—</span> : <ShareBar share={listShare(b)} anchors={anchors} />}
            <span style={{ ...ellipsis, fontSize: 12, color: "var(--muted)", textAlign: "right" }} title={b.topTitle ?? undefined}>
              {b.topTitle ?? ""}
            </span>
          </div>
        </Link>
      )}
    />
  );
}
