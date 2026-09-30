import type { ReactNode } from "react";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { rowShare } from "@/anchors/distribution";
import { cmpStr } from "@/lib/cmp";
import {
  AnchorRail,
  SectionRows,
  anchorSortable,
  type AnchorChip,
  type SectionSort,
  type SectionView,
} from "./anchor-sections";

// 앵커 분포 레일(2단계 2026-09-30 — /benchmarks·/authors·/institutions·/venues). 서버 컴포넌트, JS 없음.
// 태스크·개념처럼 절로 나누지 않는다: 항목마다 앵커 분포(anchors/distribution — 엔티티 지도와 같은 규칙)와 주 앵커가 있고,
// 레일(anchor-sections의 AnchorRail 그대로)은 주 앵커로 거르고 목록은 절 없이 **한 줄**이다.
//  - 막대·앵커 비율순은 listShare(= rowShare — /concepts 규칙: 분모 = 링크 논문 전체, 나머지는 잔여 회색)로 잰다.
//    주 앵커(칩·필터)는 분모와 무관한 argmax라 로더의 dominantKey 그대로다.
//  - 칩 = 전체 · 앵커(position 순) · 잔여. 개수 = 주 앵커가 그 칩인 항목 수, 비율 바 = 그 항목들의 편수 합 / 분포 항목 편수 합.
//  - 정렬 = 편수순 | 최근 사용순 | 앵커 비율순(?sort=anchor — 고른 앵커의 비율 desc, 전체·잔여에서는 비활성 → 편수순).
//  - "1편 항목 포함"(?all)은 숨긴다 — 네 목록 모두 1편 접힘이 없다(저자 3편 문턱은 프로필 대상 정의라 풀지 않는다).
//  - 12행 뒤 "더 보기"는 목록 전체에 1회(SectionRows). 행 모양은 페이지마다 다르고 색점·막대(AnchorDot·anchor-sections의 ShareBar — 앵커 없는 논문뿐이면 잔여 회색 한 줄)만 공용이다.
//  - dominantKey null = 분포 밖 항목(출처의 미게재 행) — "전체"에만 서고 칩·필터·비율 분모에서 빠진다.

export const ANCHOR_DIST_SORTS: readonly SectionSort[] = ["papers", "recent", "anchor"];

export type DistAnchor = { id: string; name: string; hue: string };
/** 행에서 레일이 읽는 칸. papers = 편수(칩 비율 바·편수순), year = 최근 연도(최근 사용순). */
export type DistKey = { name: string; papers: number; year: number | null; anchorShare: readonly number[]; dominantKey: string | null };

/** 행 막대·앵커 비율순 재료 — 로더 anchorShare(앵커 있는 논문 기준)를 링크 논문 전체 기준으로(rowShare). */
export function listShare(it: { anchorShare: readonly number[]; anchored: number; paperIds: readonly string[] }): number[] {
  return rowShare(it.anchorShare, it.anchored, it.paperIds.length);
}

/** 칩(앵커 position 순 → 잔여)과 분모. total = 전체 항목 수(분포 밖 포함), totalPapers = 분포 항목 편수 합. */
export function anchorDistChips<T>(items: readonly T[], anchors: readonly DistAnchor[], get: (item: T) => DistKey): {
  chips: AnchorChip[]; total: number; totalPapers: number;
} {
  const agg = new Map<string, { count: number; papers: number }>();
  let totalPapers = 0;
  for (const it of items) {
    const k = get(it);
    if (k.dominantKey == null) continue;
    const a = agg.get(k.dominantKey) ?? { count: 0, papers: 0 };
    a.count += 1;
    a.papers += k.papers;
    agg.set(k.dominantKey, a);
    totalPapers += k.papers;
  }
  const chip = (key: string, name: string, hue: string): AnchorChip => ({ key, name, hue, count: agg.get(key)?.count ?? 0, papers: agg.get(key)?.papers ?? 0 });
  return {
    chips: [...anchors.map((a) => chip(a.id, a.name, a.hue)), chip(RESIDUAL_ANCHOR.key, RESIDUAL_ANCHOR.name, RESIDUAL_ANCHOR.hue)],
    total: items.length,
    totalPapers,
  };
}

/** 필터(?anchor= → 주 앵커가 그것인 항목만) + 정렬(새 배열). 앵커 비율순은 고른 앵커의 share desc → 편수 desc → 이름. */
export function anchorDistRows<T>(items: readonly T[], view: SectionView, anchors: readonly DistAnchor[], get: (item: T) => DistKey): T[] {
  const shown = view.anchor == null ? [...items] : items.filter((it) => get(it).dominantKey === view.anchor);
  const idx = anchors.findIndex((a) => a.id === view.anchor);
  const sort = view.sort === "anchor" && (!anchorSortable(view) || idx < 0) ? "papers" : view.sort;
  const keyed = shown.map((row) => ({ row, k: get(row) }));
  keyed.sort((a, b) => {
    if (sort === "anchor") {
      const sa = a.k.anchorShare[idx] ?? 0;
      const sb = b.k.anchorShare[idx] ?? 0;
      if (sa !== sb) return sb - sa;
    } else if (sort === "recent") {
      const ya = a.k.year ?? -Infinity;
      const yb = b.k.year ?? -Infinity;
      if (ya !== yb) return yb - ya;
    }
    return b.k.papers - a.k.papers || cmpStr(a.k.name, b.k.name);
  });
  return keyed.map((x) => x.row);
}

/** 주 앵커 색점(9px — 레일 행·절 머리와 같은 크기). 분포 밖(null)은 빈 칸. */
export function AnchorDot({ dominantKey, anchors }: { dominantKey: string | null; anchors: readonly DistAnchor[] }) {
  const a = dominantKey == null ? null : anchors.find((x) => x.id === dominantKey) ?? null;
  const hue = dominantKey == null ? "transparent" : a?.hue ?? RESIDUAL_ANCHOR.hue;
  const name = dominantKey == null ? undefined : `주 앵커: ${a?.name ?? RESIDUAL_ANCHOR.name}`;
  return (
    <span
      aria-hidden={name == null ? true : undefined}
      title={name}
      data-dominant={dominantKey ?? undefined}
      style={{ display: "inline-block", width: 9, height: 9, borderRadius: 999, background: hue, flex: "0 0 auto", alignSelf: "center" }}
    />
  );
}

/**
 * 분포 레일 + 한 목록. head = 목록 머리(열 이름 줄 등, 선택), empty = 필터 결과 0일 때 문구, after = 목록 아래(레일 본문 안).
 * 페이지는 항목 배열·앵커·보기 상태와 행 렌더러만 넘긴다.
 */
export function AnchorDistList<T>(props: {
  basePath: string;
  view: SectionView;
  anchors: readonly DistAnchor[];
  items: readonly T[];
  get: (item: T) => DistKey;
  render: (item: T) => ReactNode;
  summary: readonly string[];
  head?: ReactNode;
  after?: ReactNode;
  /** 주면 머리 줄·행을 role="table"(aria-label)로 감싼다 — 행·칸 role은 페이지 렌더러가 붙인다(/authors grid 행). */
  tableLabel?: string;
}) {
  const { basePath, view, anchors, items, get, render, summary, head, after, tableLabel } = props;
  const { chips, total, totalPapers } = anchorDistChips(items, anchors, get);
  const rows = anchorDistRows(items, view, anchors, get);
  return (
    <AnchorRail
      basePath={basePath}
      view={view}
      total={total}
      totalPapers={totalPapers}
      chips={chips}
      summary={summary}
      sorts={ANCHOR_DIST_SORTS}
      showAll={false}
    >
      {anchors.length === 0 && <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 0 }}>앵커를 지정하면 항목마다 앵커 분포가 섭니다.</p>}
      {rows.length === 0 ? (
        <p style={{ color: "var(--muted)" }}>해당 앵커가 주 앵커인 항목이 없습니다.</p>
      ) : (
        <div role={tableLabel ? "table" : undefined} aria-label={tableLabel}>
          {head}
          <SectionRows rows={rows} render={render} />
        </div>
      )}
      {after}
    </AnchorRail>
  );
}
