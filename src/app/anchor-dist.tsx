import type { ReactNode } from "react";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { dominantMatches, rowShare } from "@/anchors/distribution";
import {
  AnchorRail,
  SECTION_SORTS,
  SectionRows,
  anchorIndex,
  sortSectionRows,
  type AnchorChip,
  type RailStat,
  type SectionSort,
  type SectionView,
} from "./anchor-sections";
import { FS } from "@/app/home/home-scale";
import { anchorStarStyle } from "@/app/anchor-star";

// 앵커 분포 레일(2단계 2026-09-30 — /benchmarks·/authors·/institutions·/venues). 서버 컴포넌트, JS 없음.
// 태스크·개념처럼 절로 나누지 않는다: 항목마다 앵커 분포(anchors/distribution — 엔티티 지도와 같은 규칙)와 주 앵커가 있고,
// 레일(anchor-sections의 AnchorRail 그대로)은 주 앵커로 거르고 목록은 절 없이 **한 줄**이다.
//  - 막대·앵커 정렬은 listShare(= rowShare — /concepts 규칙: 분모 = 링크 논문 전체, 나머지는 잔여 회색)로 잰다.
//    주 앵커(칩·필터)는 분모와 무관한 argmax라 로더의 dominantKey 그대로다.
//  - 칩 = 전체 · 앵커(position 순) · 잔여. 개수 = 주 앵커가 그 칩인 항목 수, 비율 바 = 그 항목들의 편수 합 / 분포 항목 편수 합.
//  - 정렬 = 열 머리(ListHead — 페이지가 head로 넘긴다): 편수 | 연도(링크 논문 최근 게재 연도) | 앵커(?sort=anchor —
//    필터 앵커면 그 비율, 전체·잔여면 집중도 = 주 앵커 비율; 어느 화면에서든 활성). 레일은 필터만.
//  - "1편 포함"(?all) 토글은 없다 — 네 목록 모두 1편 접힘이 없다(저자 3편 문턱은 프로필 대상 정의라 풀지 않는다).
//  - 캡 없음 — 절이 없어 "모두 보기"로 갈 곳이 없으니 목록 전체를 행으로(2026-10-01). 행 모양은 페이지마다 다르고
//    색점·막대(AnchorDot·anchor-sections의 ShareBar — 앵커 없는 논문뿐이면 잔여 회색 한 줄)만 공용이다.
//  - dominantKey null = 분포 밖 항목(출처의 미게재 행) — "전체"에만 서고 칩·필터·비율 분모에서 빠진다.

/** 분포 목록의 정렬(편수·연도·앵커) — 열 머리 정렬 전부와 같다. */
export const ANCHOR_DIST_SORTS: readonly SectionSort[] = SECTION_SORTS;

export type DistAnchor = { id: string; name: string; hue: string };
/** 행에서 레일이 읽는 칸. papers = 편수(칩 비율 바·편수 정렬), year = 링크 논문 최근 게재 연도(연도 정렬). anchorShare = listShare. */
export type DistKey = { name: string; papers: number; year: number | null; anchorShare: readonly number[]; dominantKey: string | null };

/** 행 막대·앵커 정렬 재료 — 로더 anchorShare(앵커 있는 논문 기준)를 링크 논문 전체 기준으로(rowShare). */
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

/**
 * 필터(?anchor= → 주 앵커가 그것인 항목만) + 정렬(새 배열, sortSectionRows 한 벌). 앵커 정렬은 필터 앵커면 그 share desc,
 * 전체·잔여·모르는 키면 집중도(max share) desc → 편수 desc → 이름. 분포 밖(share [])은 0.
 */
export function anchorDistRows<T>(items: readonly T[], view: SectionView, anchors: readonly DistAnchor[], get: (item: T) => DistKey): T[] {
  const shown = view.anchor == null ? items : items.filter((it) => dominantMatches(get(it).dominantKey, view.anchor));
  return sortSectionRows(shown, view.sort, (it) => {
    const k = get(it);
    return { papers: k.papers, year: k.year, name: k.name, share: k.anchorShare };
  }, anchorIndex(view, anchors));
}

/** 주 앵커 색점(9px — 레일 행·절 머리와 같은 크기). 분포 밖(null)은 빈 칸.
 *  labelled = 표 칸 안(/authors role="table")의 색점 — title만인 점은 보조기술에 이름이 없어 "주 앵커" 열의 칸이 비어 읽힌다.
 *  그때만 role="img"·aria-label로 이름을 준다(표 밖 목록은 이름 칸이 바로 옆이라 그대로 — 겉모습은 같다). */
export function AnchorDot({ dominantKey, anchors, labelled }: { dominantKey: string | null; anchors: readonly DistAnchor[]; labelled?: boolean }) {
  const a = dominantKey == null ? null : anchors.find((x) => x.id === dominantKey) ?? null;
  const hue = dominantKey == null ? "transparent" : a?.hue ?? RESIDUAL_ANCHOR.hue;
  const name = dominantKey == null ? undefined : `주 앵커: ${a?.name ?? RESIDUAL_ANCHOR.name}`;
  return (
    <span
      role={labelled && name != null ? "img" : undefined}
      aria-label={labelled ? name : undefined}
      aria-hidden={name == null ? true : undefined}
      title={name}
      data-dominant={dominantKey ?? undefined}
      style={dominantKey == null
        ? { display: "inline-block", width: 9, height: 9, borderRadius: 999, background: hue, flex: "0 0 auto", alignSelf: "center" }
        : { ...anchorStarStyle(hue, 9), alignSelf: "center" }}
    />
  );
}

/**
 * 분포 레일 + 한 목록(캡 없음). head = 목록 열 머리(ListHead — 정렬 링크), after = 목록 아래(레일 본문 안).
 * 페이지는 항목 배열·앵커·보기 상태와 열 머리·행 렌더러만 넘긴다.
 */
export function AnchorDistList<T>(props: {
  basePath: string;
  view: SectionView;
  anchors: readonly DistAnchor[];
  items: readonly T[];
  get: (item: T) => DistKey;
  render: (item: T) => ReactNode;
  stats: readonly RailStat[];
  head?: ReactNode;
  after?: ReactNode;
  /** 주면 머리 줄·행을 role="table"(aria-label)로 감싼다 — 행·칸 role은 페이지 렌더러가 붙인다(/authors grid 행). */
  tableLabel?: string;
}) {
  const { basePath, view, anchors, items, get, render, stats, head, after, tableLabel } = props;
  const { chips, total, totalPapers } = anchorDistChips(items, anchors, get);
  const rows = anchorDistRows(items, view, anchors, get);
  return (
    <AnchorRail
      basePath={basePath}
      view={view}
      total={total}
      totalPapers={totalPapers}
      chips={chips}
      anchorCount={anchors.length}
      stats={stats}
    >
      {anchors.length === 0 && <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0 }}>앵커를 지정하면 항목마다 앵커 분포가 섭니다.</p>}
      {rows.length === 0 ? (
        <p style={{ color: "var(--muted)" }}>해당 앵커가 주 앵커인 항목이 없습니다.</p>
      ) : (
        // .lens-rows — 열 머리와 줄만 칸 폭 질의의 기준(레일은 빼고 — globals.css .lens-*, 좁은 칸 꼴은 목록이 lensRow로 넘긴다).
        <div role={tableLabel ? "table" : undefined} aria-label={tableLabel} className="lens-rows">
          {head}
          <SectionRows rows={rows} render={render} />
        </div>
      )}
      {after}
    </AnchorRail>
  );
}
