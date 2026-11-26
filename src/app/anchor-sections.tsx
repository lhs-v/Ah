import { Fragment, type CSSProperties, type ReactNode } from "react";
import RowLink from "@/app/row-link";
import { ANCHOR_MAX, SECTION_ROW_LIMIT } from "@/anchors/vocab";
import { CONTENT_MAX_W, FS, FS_BADGE, GAP, PAGE_PAD, RAIL_W, TWO_COL_MIN_W } from "@/app/home/home-scale";
import { cmpStr } from "@/lib/cmp";
import { RESIDUAL_HUE } from "@/anchors/palette";
import { ANCHOR_PARAM, readAnchorParam } from "./anchor-param";
import { NAV_BAR_H } from "./nav-tabs";
import { withFrom } from "./nav-back";
import { anchorInks } from "@/graph/light-color";
import { AnchorStar, anchorBarStyle, anchorGlowLayer, anchorGlowInk } from "./anchor-star";

// 앵커 절 공용 부품(/tasks·/concepts — 2026-09-25 사용자 결정 · 목록 UX 정리 2026-10-01). 서버 컴포넌트, JS 없음.
//  - 페이지네이션·탭 대신: 앵커 칩 줄(전체·공통·앵커·잔여, 개수 — 클릭 = 그 절만 = ?anchor=) + sticky 절 머리 +
//    전체 화면은 절당 SECTION_ROW_LIMIT행 + 절 끝 "{절} … N개 모두 보기 →"(= 그 절 필터 화면 — 거기서는 캡 없이 전부).
//  - 넓은 화면(TWO_COL_MIN_W 960 이상 — 10-07 통일, 홈·인박스와 같은 분기)은 왼쪽 레일 = **필터만**(머리줄 "앵커 N/6"+[관리] 버튼·앵커 행·요약 숫자 타일), 좁으면 레일이 칩 줄로 접힌다 — CSS 미디어 쿼리 하나.
//  - 정렬은 목록 맨 위 열 머리(ListHead — 편수·앵커·연도 링크, 현재 열 "▼ "·aria-current, 표 안이면 aria-sort)가, "1편 포함" 토글(?all=1)도 그 머리 마지막 칸이 맡는다.
//  - 칩 모양·토큰은 서재 칩(library-filters.tsx)과 같다. 색은 앵커 팔레트(칩의 hue)와 기존 토큰뿐 — 새 색 없음.
//  - URL: ?sort=recent|anchor(기본 편수순이면 뺀다) · ?all=1. 링크는 바꾸는 키만 바꾸고 나머지를 싣는다(sectionHref).
//  - 앵커 정렬(?sort=anchor)은 어느 화면에서든 활성: 필터가 앵커 하나면 그 앵커 비율, 전체·공통·잔여면 집중도(= 주 앵커 비율).
//    비율은 링크 논문 전체 기준(rowShare — /concepts anchorShare와 같은 분모). 앵커 열이 없는 /tasks는 SORTS_WITHOUT_ANCHOR.
//  - 앵커 분포 레일(/benchmarks·/authors·/institutions·/venues — anchor-dist.tsx)도 같은 레일·열 머리를 쓰고 절이 없어 캡도 없다.
//    ShareBar(72×6 비율 막대)도 여기 한 벌 — /concepts 행과 분포 레일 행이 같이 쓴다.

export type AnchorChip = {
  key: string; // ?anchor= 값(anchorId | common | residual)
  name: string;
  hue: string;
  count: number; // 절의 항목 수(개념·태스크) — 0이면 칩을 흐리게(링크는 유지)
  papers: number; // 절의 논문 편수 — 레일 비율 바(papers / totalPapers)
};
export type SectionSort = "papers" | "recent" | "anchor";
export type SectionView = { anchor: string | null; sort: SectionSort; all: boolean };

/** 열 머리 정렬 전부(편수·연도·앵커) — /concepts와 분포 레일 4페이지. */
export const SECTION_SORTS: readonly SectionSort[] = ["papers", "recent", "anchor"];
/** 앵커 열이 없는 목록(/tasks — 태스크는 절 = 앵커 단일 소속)의 정렬. ?sort=anchor는 편수순으로 떨군다. */
export const SORTS_WITHOUT_ANCHOR: readonly SectionSort[] = ["papers", "recent"];

type Params = Record<string, string | string[] | undefined>;
const first = (raw: string | string[] | undefined) => (Array.isArray(raw) ? raw[0] : raw)?.trim();

/** searchParams → 보기 상태. ?anchor=는 readAnchorParam(옛 이름 호환) · sorts 밖 sort는 편수순 · all은 "1"만 켠다. */
export function readSectionView(sp: Params, sorts: readonly SectionSort[] = SECTION_SORTS): SectionView {
  const raw = first(sp.sort);
  const sort = sorts.find((x) => x === raw) ?? "papers";
  return { anchor: readAnchorParam(sp), sort, all: first(sp.all) === "1" };
}

/** 현재 보기에서 patch만 바꾼 주소 — 파라미터 순서 고정(anchor·sort·all), 기본값은 싣지 않는다("빈 값 = 삭제" 규약). */
export function sectionHref(basePath: string, view: SectionView, patch: Partial<SectionView>): string {
  const next = { ...view, ...patch };
  const qs = new URLSearchParams();
  if (next.anchor) qs.set(ANCHOR_PARAM, next.anchor);
  if (next.sort !== "papers") qs.set("sort", next.sort);
  if (next.all) qs.set("all", "1");
  const s = qs.toString();
  return s ? `${basePath}?${s}` : basePath;
}

/**
 * 한 앵커 절로 가는 딥링크(태스크 상세 "앵커 절 →") — ?all=1을 싣는다. 그 절에서 1편뿐인 항목은 기본 화면에서 접힘 줄에 숨으므로
 * 들어온 항목이 행으로 보이게(편수를 따로 세지 않고 항상 — 가장 단순한 쪽).
 */
export function anchorSectionLink(basePath: string, anchorId: string): string {
  return sectionHref(basePath, { anchor: anchorId, sort: "papers", all: true }, {});
}

/** 필터 앵커의 share 인덱스(anchors 순) — 앵커 하나를 고른 보기가 아니면(전체·공통·잔여·모르는 키) null. */
export function anchorIndex(view: Pick<SectionView, "anchor">, anchors: readonly { id: string }[]): number | null {
  const i = view.anchor == null ? -1 : anchors.findIndex((a) => a.id === view.anchor);
  return i < 0 ? null : i;
}

/** 앵커 열의 정렬 키 — idx(필터 앵커)가 있으면 그 앵커 비율, 없으면 집중도 = 최대 비율. share는 링크 논문 전체 기준(rowShare). */
export function anchorSortKey(share: readonly number[], idx: number | null): number {
  if (idx != null) return share[idx] ?? 0;
  return share.reduce((m, s) => Math.max(m, s), 0);
}

/**
 * 목록 행 정렬(새 배열). 편수 = 편수 내림 → 이름(cmpStr) · 연도(recent) = 링크 논문 최근 게재 연도 내림(연도 없음은 끝) → 편수 → 이름 ·
 * 앵커 = anchorSortKey(share, anchorIdx) 내림 → 편수 → 이름(share를 안 주는 행은 0).
 */
export function sortSectionRows<T>(
  rows: readonly T[],
  sort: SectionSort,
  get: (row: T) => { papers: number; year: number | null; name: string; share?: readonly number[] },
  anchorIdx: number | null = null,
): T[] {
  const keyed = rows.map((row) => {
    const k = get(row);
    return { row, k, a: sort === "anchor" ? anchorSortKey(k.share ?? [], anchorIdx) : 0 };
  });
  keyed.sort((a, b) => {
    if (sort === "recent") {
      const ya = a.k.year ?? -Infinity;
      const yb = b.k.year ?? -Infinity;
      if (ya !== yb) return yb - ya;
    } else if (sort === "anchor" && a.a !== b.a) {
      return b.a - a.a;
    }
    return b.k.papers - a.k.papers || cmpStr(a.k.name, b.k.name);
  });
  return keyed.map((x) => x.row);
}

const DIM = 0.45;

// 서재 칩 문법(library-filters.tsx) — 활성은 앵커 색 배경(전체는 텍스트색), 비활성은 surface·muted.
function chipStyle(active: boolean, hue: string | null, empty: boolean): CSSProperties {
  return {
    fontSize: FS[0],
    padding: "3px 9px",
    borderRadius: 999,
    border: `1px solid ${active && hue ? anchorInks(hue).mid : "var(--border)"}`,
    background: active ? (hue ? anchorInks(hue).mid : "var(--text)") : "var(--surface)",
    ...(active && hue ? { boxShadow: anchorBarStyle(hue).boxShadow } : {}), // 활성 칩은 앵커 빛으로 옅게 번진다
    color: active ? "#0b0d10" : "var(--muted)",
    textDecoration: "none",
    whiteSpace: "nowrap",
    ...(empty ? { opacity: DIM } : {}),
  };
}

/** "전체" 행·칩 앞의 빈 원 — 다른 행의 색점(9px)과 같은 크기, 채움 없는 테두리(레일 = muted, 칩 = 글자색 — 새 색 없음). 칸을 맞춘다. */
function HollowDot({ ink = "var(--muted)", style }: { ink?: string; style?: CSSProperties }) {
  return (
    <span
      aria-hidden
      style={{ display: "inline-block", width: 9, height: 9, borderRadius: 999, boxSizing: "border-box", border: `1px solid ${ink}`, background: "transparent", ...style }}
    />
  );
}

/** 가로 칩 줄 — "전체" 먼저(빈 원), 이어서 chips 순서(공통·앵커 position 순·잔여). 좁은 화면의 레일 폴백이기도 하다. */
export function AnchorChipBar(props: { basePath: string; view: SectionView; total: number; chips: readonly AnchorChip[]; flush?: boolean }) {
  const { basePath, view, total, chips, flush } = props;
  const count = (n: number) => <span style={{ marginLeft: 5, fontVariantNumeric: "tabular-nums" }}>{n}</span>;
  return (
    <nav aria-label="앵커 절" style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: flush ? 0 : "0 0 12px", ...(flush ? { flex: "1 1 auto", minWidth: 0 } : {}) }}>
      <RowLink href={sectionHref(basePath, view, { anchor: null })} aria-current={view.anchor == null ? "page" : undefined} style={chipStyle(view.anchor == null, null, false)}>
        {/* 칩 글자색을 따른다(활성 칩의 어두운 글자 위에서도 보이게) · 글자 가운데에 맞춘다. */}
        <HollowDot ink="currentColor" style={{ marginRight: 5, verticalAlign: "middle", position: "relative", top: -1 }} />
        전체{count(total)}
      </RowLink>
      {chips.map((c) => {
        const active = view.anchor === c.key;
        return (
          <RowLink key={c.key} href={sectionHref(basePath, view, { anchor: c.key })} aria-current={active ? "page" : undefined} style={chipStyle(active, c.hue, c.count === 0)}>
            {c.name}{count(c.count)}
          </RowLink>
        );
      })}
    </nav>
  );
}

/** 절 머리 — 색점·이름·meta. 스크롤 중에도 절 이름이 보이게 전역 nav 바로 아래에 붙는다(sticky). */
export function AnchorSectionHead({ hue, name, meta }: { hue: string; name: string; meta: ReactNode }) {
  return (
    <div
      style={{
        position: "sticky", top: NAV_BAR_H, zIndex: 1, background: "var(--bg)",
        display: "flex", alignItems: "center", gap: 8, marginBottom: 6, padding: "4px 0", borderBottom: "1px solid var(--border)",
      }}
    >
      <AnchorStar hue={hue} size={9} />
      <span style={{ fontSize: FS[1], fontWeight: 600, color: "var(--text)" }}>{name}</span>
      <span style={{ fontSize: FS[0], color: "var(--muted)" }}>{meta}</span>
    </div>
  );
}

/**
 * 목록 행 — more(절 필터 화면으로 가는 링크)가 있으면 앞 SECTION_ROW_LIMIT행 + 절 끝 "{label} →"(전체 화면의 절),
 * 없으면 캡 없이 전부(앵커 필터 화면의 한 절·절 없는 분포 목록). 접힘(<details>)은 없다 — 2026-10-01 사용자 지적("더 보기"는 전달력이 낮다).
 */
export function SectionRows<T>({ rows, render, more }: { rows: readonly T[]; render: (row: T) => ReactNode; more?: { href: string; label: string } }) {
  const capped = more != null && rows.length > SECTION_ROW_LIMIT;
  const head = capped ? rows.slice(0, SECTION_ROW_LIMIT) : rows;
  return (
    <>
      {head.map((r, i) => <Fragment key={i}>{render(r)}</Fragment>)}
      {capped && (
        <RowLink href={more.href} style={{ display: "block", fontSize: FS[0], color: "var(--link)", textDecoration: "none", padding: "0.4rem 0.4rem 0.4rem 17px" }}>
          {`${more.label} →`}
        </RowLink>
      )}
    </>
  );
}

const pct = (x: number) => `${Math.round(Math.max(0, Math.min(1, x)) * 1000) / 10}%`;

/**
 * 앵커 비율 미니 바(72×6) — 앵커 구간은 팔레트 색, 나머지(잔여 논문)는 바탕 회색이 그대로 보인다(지도 카드 AnchorBar 문법).
 * share 인덱스 = anchors 순(position 순). /concepts 행(분모 = 링크 논문 전체)과 분포 레일 행(분모 = 앵커 있는 논문)이 같이 쓴다.
 */
export function ShareBar({ share, anchors }: { share: readonly number[]; anchors: readonly { name: string; hue: string }[] }) {
  const parts = share.map((s, i) => ({ s, i })).filter((x) => x.s > 0);
  const rest = 1 - parts.reduce((sum, x) => sum + x.s, 0);
  const label = [
    ...parts.map(({ s, i }) => `${anchors[i]?.name ?? ""} ${Math.round(s * 100)}%`),
    ...(rest > 1e-9 ? [`잔여 ${Math.round(rest * 100)}%`] : []),
  ].join(" · ");
  return (
    <span
      role="img"
      title={label}
      aria-label={label}
      style={{ position: "relative", display: "flex", width: 72, height: 6, alignSelf: "center" }}
    >
      {/* 번짐 층 — 같은 조각을 앵커 색 그대로 흐리게(몸 아래) */}
      <span aria-hidden style={anchorGlowLayer(3)}>
        {parts.map(({ s, i }) => (
          <span key={i} style={{ flex: `0 0 ${(s * 100).toFixed(1)}%`, background: anchorGlowInk(anchors[i]?.hue ?? RESIDUAL_HUE) }} />
        ))}
      </span>
      {/* 몸 — 또렷한 중간 색 조각 */}
      <span style={{ position: "relative", display: "flex", width: "100%", height: "100%", borderRadius: 3, overflow: "hidden", background: anchorInks(RESIDUAL_HUE).mid }}>
        {parts.map(({ s, i }) => (
          <span key={i} style={{ flex: `0 0 ${(s * 100).toFixed(1)}%`, background: anchorInks(anchors[i]?.hue ?? RESIDUAL_HUE).mid }} />
        ))}
      </span>
    </span>
  );
}

/** 레일 행 — 색점·이름·개수·60×4 논문 비율 바. 전체 행(hue null)은 빈 원 + 바 자리 비움으로 칸을 맞춘다. */
function RailRow(props: { href: string; active: boolean; hue: string | null; name: string; count: number; share: number | null; empty: boolean }) {
  const { href, active, hue, name, count, share, empty } = props;
  return (
    <RowLink
      href={href}
      aria-current={active ? "page" : undefined}
      style={{
        display: "grid", gridTemplateColumns: "9px minmax(0, 1fr) auto 60px", alignItems: "center", columnGap: 8,
        padding: "4px 6px", borderRadius: 6, textDecoration: "none", fontSize: FS[0],
        color: active ? "var(--text)" : "var(--muted)", fontWeight: active ? 600 : 400,
        background: active ? "var(--surface)" : "transparent",
        ...(empty ? { opacity: DIM } : {}),
      }}
    >
      {hue == null ? <HollowDot /> : <AnchorStar hue={hue} size={9} />}
      <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={name}>{name}</span>
      <span style={{ fontSize: FS[0], fontVariantNumeric: "tabular-nums" }}>{count}</span>
      {share == null ? (
        <span />
      ) : (
        <span aria-hidden style={{ display: "block", width: 60, height: 4, borderRadius: 2, background: "var(--border)" }}>
          {/* 몫 막대 = 앵커 빛(번짐이 보이게 틀은 자르지 않고 막대 끝을 둥글린다) */}
          <span style={{ display: "block", height: "100%", width: pct(share), borderRadius: 2, ...(hue ? anchorBarStyle(hue) : { background: "var(--text)" }) }} />
        </span>
      )}
    </RowLink>
  );
}

/**
 * 앵커 관리 페이지(/anchors) 작은 버튼 — 순서·색·승격은 거기서 한다. ?from=지금 주소(레일 머리줄·좁은 폭 칩 줄 공용).
 * 모양은 칩 문법(surface·border·text — 새 색 없음) 24px. 앵커가 0개면 기존 강조 토큰(accent-teal) 테두리로 눈에 띄게.
 */
function ManageButton({ selfPath, emphasize }: { selfPath: string; emphasize: boolean }) {
  return (
    <RowLink
      href={withFrom("/anchors", selfPath)}
      aria-label="앵커 관리"
      style={{
        display: "inline-flex", alignItems: "center", boxSizing: "border-box", height: 24, padding: "0 10px", flex: "0 0 auto",
        fontSize: FS[0], borderRadius: 6, textDecoration: "none", whiteSpace: "nowrap",
        border: `1px solid ${emphasize ? "var(--accent-teal)" : "var(--border)"}`, background: "var(--surface)", color: "var(--text)",
      }}
    >
      관리
    </RowLink>
  );
}

const tileBox: CSSProperties = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6, padding: "6px 8px" };

/** 요약 숫자 타일 하나 — 숫자(16px·600) 위, 라벨(11px) 아래. 2열 격자 안에서 홀수 마지막은 자연히 한 칸.
 *  href가 있으면 같은 타일 모양의 링크(진입점 — /concepts "제안 N건 →"): 라벨 끝 화살표·링크색, 숫자는 대기 강조색(accent-gold). */
function StatTile({ label, value, href }: RailStat) {
  if (href) {
    return (
      <RowLink href={href} style={{ ...tileBox, display: "block", textDecoration: "none" }}>
        <div style={{ fontSize: FS[1], fontWeight: 600, color: "var(--accent-gold)" }}>{value}</div>
        <div style={{ fontSize: FS_BADGE, color: "var(--link)" }}>{`${label} →`}</div>
      </RowLink>
    );
  }
  return (
    <div style={tileBox}>
      <div style={{ fontSize: FS[1], fontWeight: 600, color: "var(--text)" }}>{value}</div>
      <div style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>{label}</div>
    </div>
  );
}

const headLink = (on: boolean): CSSProperties => ({
  color: on ? "var(--text)" : "var(--muted)", fontWeight: on ? 600 : 400, textDecoration: on ? "none" : "underline", textUnderlineOffset: 3,
});

/** 열 머리 칸 — sort가 있으면 정렬 링크(?sort=). title = 열 설명(툴팁), align = 행 칸과 같은 정렬. */
export type ListColumn = { label: string; sort?: SectionSort; title?: string; align?: "right"; ariaLabel?: string };

/** 앵커 열 머리 문구 — 필터가 앵커 하나면 "{앵커명} 비율", 아니면(전체·공통·잔여) "앵커 집중도". */
export function anchorColumnLabel(view: Pick<SectionView, "anchor">, anchors: readonly { id: string; name: string }[]): string {
  const i = anchorIndex(view, anchors);
  return i == null ? "앵커 집중도" : `${anchors[i].name} 비율`;
}

/** 정렬되는 세 열(편수·앵커·연도)의 머리 칸 — 페이지가 자기 열 순서에 끼운다. */
export function sortColumns(view: Pick<SectionView, "anchor">, anchors: readonly { id: string; name: string }[]): {
  papers: ListColumn; anchor: ListColumn; year: ListColumn;
} {
  const i = anchorIndex(view, anchors);
  return {
    papers: { label: "편수", sort: "papers", align: "right", title: "링크된 논문 편수" },
    anchor: {
      label: anchorColumnLabel(view, anchors),
      sort: "anchor",
      // 72px 칸에서 말줄임될 수 있다 — 전체 문구는 title로.
      title: `${anchorColumnLabel(view, anchors)} — ${i == null ? "주 앵커 비율" : "이 앵커 비율"}(링크된 논문 전체 기준)`,
    },
    year: { label: "연도", sort: "recent", title: "링크된 논문의 최근 게재 연도" },
  };
}

const headEllipsis: CSSProperties = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };

/** 렌즈 목록의 좁은 칸 꼴 — cols = 600 아래 칸의 격자(이름 칸을 넓힌다), hide = 접을 칸(1부터 센 순서 — 열 머리와 줄이 같은 순서). */
export type LensNarrow = { cols: string; hide: readonly number[] };

/**
 * 렌즈 목록 줄 꼴의 한 자리(2026-11-26 — globals.css .lens-*): 넓은 칸은 표(cols), .lens-rows로 감싼 칸이 600 아래면 narrow.cols로 바꾸고
 * narrow.hide 칸을 접는다. 열 머리(ListHead narrow)와 줄이 같은 값을 쓴다. 460에서 개념 이름이 79px만 받아 "Large lang…"·기관 이름이 116px로
 * 잘렸다(막대·연도가 자리를 먹었다) — 좁은 표는 중요한 칸만, 나머지는 상세 화면(NN/g mobile tables).
 */
export function lensRow(cols: string, narrow?: LensNarrow): { className: string; style: CSSProperties } {
  return {
    className: ["lens-row", ...(narrow?.hide ?? []).map((n) => `lens-h${n}`)].join(" "),
    style: { "--lens-cols": cols, ...(narrow ? { "--lens-cols-n": narrow.cols } : {}) } as CSSProperties,
  };
}

/**
 * 목록 열 머리 한 줄(목록 맨 위 1회 — sticky 아님: 절 머리가 sticky라 겹치지 않게). 칸 격자(columns·padding·gap)는 행과 같은 값을 넘긴다.
 * 정렬 칸은 링크 — 현재 정렬에 "▼ "(앞에 — 말줄임돼도 남는다)·aria-current. 모두 내림차순.
 * semantic이면(/authors처럼 목록이 role="table"일 때만) role="row"·columnheader·aria-sort를 싣는다 — 표 밖에서는 무효 ARIA라 싣지 않는다.
 * allToggle이면 마지막 칸에 "1편 포함"(?all=1, 켜짐 = aria-current) — 칸 라벨은 행과 같은 정렬을 지키고, 좁으면 토글이 라벨 아래로 접힌다.
 */
export function ListHead(props: {
  basePath: string;
  view: SectionView;
  columns: string;
  /** 좁은 칸 꼴(lensRow) — 줄과 같은 값을 넘긴다. 없으면 표 그대로. */
  narrow?: LensNarrow;
  padding: string;
  gap?: number;
  cells: readonly ListColumn[];
  allToggle?: boolean;
  semantic?: boolean;
}) {
  const { basePath, view, columns, narrow, padding, gap = 10, cells, allToggle, semantic } = props;
  const lens = lensRow(columns, narrow);
  // 이 목록에 없는 정렬(?sort=anchor인데 앵커 열 없음)은 편수순으로 물러선다 — 행 정렬과 같은 규칙.
  const current: SectionSort = cells.some((c) => c.sort === view.sort) ? view.sort : "papers";
  const last = cells.length - 1;
  const toggle = allToggle && (
    <RowLink
      href={sectionHref(basePath, view, { all: !view.all })}
      aria-current={view.all ? "true" : undefined}
      style={{ ...headLink(view.all), whiteSpace: "nowrap" }}
    >
      {`${view.all ? "☑" : "☐"} 1편 포함`}
    </RowLink>
  );
  return (
    <div
      role={semantic ? "row" : undefined}
      className={lens.className}
      style={{
        ...lens.style, columnGap: gap, alignItems: "end",
        padding, borderBottom: "1px solid var(--border)", fontSize: FS[0], color: "var(--muted)",
      }}
    >
      {cells.map((c, i) => {
        const on = c.sort != null && c.sort === current;
        const right = c.align === "right";
        const label = c.sort ? (
          <RowLink href={sectionHref(basePath, view, { sort: c.sort })} aria-current={on ? "true" : undefined} style={headLink(on)}>
            {`${on ? "▼ " : ""}${c.label}`}
          </RowLink>
        ) : (
          c.label
        );
        const withToggle = i === last && toggle;
        return (
          <span
            key={i}
            role={semantic ? "columnheader" : undefined}
            aria-sort={semantic && on ? "descending" : undefined}
            aria-label={c.ariaLabel}
            title={c.title}
            style={{
              padding: "4px 0", minWidth: 0, textAlign: right ? "right" : "left",
              ...(withToggle
                ? // 오른쪽 정렬 칸은 [토글, 라벨]을 wrap-reverse로 — 한 줄이면 라벨이 맨 오른쪽(행과 같은 정렬), 접히면 라벨 위·토글 아래.
                  { display: "flex", flexWrap: right ? "wrap-reverse" : "wrap", justifyContent: right ? "flex-end" : "space-between", columnGap: 10, alignItems: "baseline" }
                : headEllipsis),
            }}
          >
            {withToggle && right && toggle}
            {label}
            {withToggle && !right && toggle}
          </span>
        );
      })}
    </div>
  );
}

// 폭·레일·분기는 home-scale 정본(2026-10-07 목적 기반 통일 — "같은 일 = 같은 값"): 본문 CONTENT_MAX_W 1120은 좁은 화면이나 넓은 화면이나
// 같고(옛 900 → ≥1200에서 1164 폐지), 넓은 화면(TWO_COL_MIN_W 960 이상)은 그 안을 레일 RAIL_W 240 + 간격 GAP.column 32 + 본문(1fr ≥ 848)으로
// 나눈다. 레일 sticky top = 내비 + 페이지 위 여백 PAGE_PAD(본문이 시작하는 자리와 같은 선) · 아래도 같은 여백.
const railCss = `
.anchor-rail-main { max-width: ${CONTENT_MAX_W}px; }
.anchor-rail-side { display: none; }
@media (min-width: ${TWO_COL_MIN_W}px) {
  .anchor-rail { display: grid; grid-template-columns: ${RAIL_W}px minmax(0, 1fr); column-gap: ${GAP.column}px; align-items: start; }
  .anchor-rail-side { display: block; grid-column: 1; grid-row: 1; position: sticky; top: ${NAV_BAR_H + PAGE_PAD}px; max-height: calc(100vh - ${NAV_BAR_H + PAGE_PAD * 2}px); overflow-y: auto; }
  .anchor-rail-body { grid-column: 2; grid-row: 1; min-width: 0; }
  .anchor-rail-narrow { display: none; }
}
`;

/**
 * 앵커 레일 페이지의 <main> — 폭(CONTENT_MAX_W — 넓은 화면도 같은 폭 안에서 레일을 나눈다)과 레일 CSS를 페이지 쪽에서 싣는다.
 * 그래서 AnchorRail이 서지 않는 빈 상태("아직 … 없습니다")에서도 본문 폭이 유지된다.
 */
export function AnchorRailMain({ children }: { children: ReactNode }) {
  return (
    <main className="anchor-rail-main" style={{ margin: "0 auto", padding: PAGE_PAD }}>
      <style>{railCss}</style>
      {children}
    </main>
  );
}

const railHeading: CSSProperties = { fontSize: FS_BADGE, color: "var(--muted)", textTransform: "uppercase", letterSpacing: 0.4, margin: "14px 6px 6px" };

/** 레일 요약 숫자 한 칸(넓은 화면 = 타일, 좁은 화면 = "라벨 값" 한 줄). */
/** href = 그 타일이 진입점(링크)일 때만 — 숫자가 0이면 호출자가 항목 자체를 넣지 않는다(늘 비활성인 자리 금지). */
export type RailStat = { label: string; value: number | string; href?: string };

/**
 * 두 칸 레이아웃 — 넓은 화면(TWO_COL_MIN_W 960 이상): 왼쪽 sticky 레일(필터만 — 머리줄 "앵커 N/6"+[관리]·앵커 행·요약 숫자 타일) + 본문.
 * 좁은 화면: 레일을 숨기고 본문 위에 요약 한 줄·칩 줄(오른쪽 끝 [관리]). 정렬·1편 포함은 본문의 열 머리(ListHead)가 맡는다.
 * anchorCount = 지금 앵커 수(상한 ANCHOR_MAX) — 0이면 [관리]를 강조하고 타일 아래에 안내 한 줄.
 * 전환은 CSS뿐(JS 없음) — CSS는 AnchorRailMain이 싣는다.
 */
export function AnchorRail(props: {
  basePath: string;
  view: SectionView;
  total: number;
  totalPapers: number;
  chips: readonly AnchorChip[];
  anchorCount: number;
  stats: readonly RailStat[];
  children: ReactNode;
}) {
  const { basePath, view, total, totalPapers, chips, anchorCount, stats, children } = props;
  const selfPath = sectionHref(basePath, view, {});
  const share = (papers: number) => (totalPapers > 0 ? papers / totalPapers : 0);
  const none = anchorCount === 0;
  return (
    <div className="anchor-rail">
      <div className="anchor-rail-body">
        <div className="anchor-rail-narrow">
          <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px" }}>
            {stats.map((s, i) => (
              <Fragment key={s.label}>
                {i > 0 && " · "}
                {s.href ? <RowLink href={s.href} style={{ color: "var(--link)", textDecoration: "none" }}>{`${s.label} ${s.value} →`}</RowLink> : `${s.label} ${s.value}`}
              </Fragment>
            ))}
          </p>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 8, margin: "0 0 12px" }}>
            <AnchorChipBar basePath={basePath} view={view} total={total} chips={chips} flush />
            <ManageButton selfPath={selfPath} emphasize={none} />
          </div>
        </div>
        {children}
      </div>
      <aside className="anchor-rail-side" aria-label="앵커 절 레일">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "0 6px 8px" }}>
          <span style={{ fontSize: FS[0], fontWeight: 600, color: "var(--text)", fontVariantNumeric: "tabular-nums" }}>{`앵커 ${anchorCount}/${ANCHOR_MAX}`}</span>
          <ManageButton selfPath={selfPath} emphasize={none} />
        </div>
        <nav aria-label="앵커 절" style={{ display: "flex", flexDirection: "column", gap: 1 }}>
          <RailRow href={sectionHref(basePath, view, { anchor: null })} active={view.anchor == null} hue={null} name="전체" count={total} share={null} empty={false} />
          {chips.map((c) => (
            <RailRow
              key={c.key}
              href={sectionHref(basePath, view, { anchor: c.key })}
              active={view.anchor === c.key}
              hue={c.hue}
              name={c.name}
              count={c.count}
              share={share(c.papers)}
              empty={c.count === 0}
            />
          ))}
        </nav>
        <div style={railHeading}>요약</div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, padding: "0 6px" }}>
          {stats.map((s) => <StatTile key={s.label} label={s.label} value={s.value} href={s.href} />)}
        </div>
        {none && <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "8px 6px 0" }}>앵커를 지정하면 절이 생깁니다</p>}
      </aside>
    </div>
  );
}
