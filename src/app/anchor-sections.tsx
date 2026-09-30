import { Fragment, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { MAIN_W, RAIL_GAP, RAIL_W, SECTION_ROW_LIMIT } from "@/anchors/vocab";
import { cmpStr } from "@/lib/cmp";
import { RESIDUAL_ANCHOR, RESIDUAL_HUE } from "@/anchors/palette";
import { ANCHOR_PARAM, readAnchorParam } from "./anchor-param";
import { NAV_BAR_H } from "./nav-tabs";
import { withFrom } from "./nav-back";

// 앵커 절 공용 부품(/tasks·/concepts — 2026-09-25 사용자 결정). 서버 컴포넌트, JS 없음.
//  - 페이지네이션·탭 대신: 앵커 칩 줄(전체·공통·앵커·잔여, 개수 — 클릭 = 그 절만 = ?anchor=) + sticky 절 머리 + 절당 SECTION_ROW_LIMIT행·나머지 <details>.
//  - 넓은 화면(1200px 이상)은 왼쪽 레일(앵커 행·보기 옵션·요약 숫자·앵커 관리 링크), 좁으면 레일이 칩 줄로 접힌다 — CSS 미디어 쿼리 하나.
//  - 칩 모양·토큰은 서재 칩(library-filters.tsx)과 같다. 색은 앵커 팔레트(칩의 hue)와 기존 토큰뿐 — 새 색 없음.
//  - 보기 옵션 URL: ?sort=recent(기본 편수순이면 뺀다) · ?all=1(1편 항목도 행으로). 링크는 바꾸는 키만 바꾸고 나머지를 싣는다.
//  - 앵커 분포 레일(/benchmarks·/authors·/institutions·/venues — anchor-dist.tsx)은 같은 레일에 ?sort=anchor(고른 앵커 비율순)를
//    더 켜고 ?all 토글은 숨긴다(sorts·showAll prop). ShareBar(72×6 비율 막대)도 여기 한 벌 — /concepts 행과 분포 레일 행이 같이 쓴다.

export type AnchorChip = {
  key: string; // ?anchor= 값(anchorId | common | residual)
  name: string;
  hue: string;
  count: number; // 절의 항목 수(개념·태스크) — 0이면 칩을 흐리게(링크는 유지)
  papers: number; // 절의 논문 편수 — 레일 비율 바(papers / totalPapers)
};
export type SectionSort = "papers" | "recent" | "anchor";
export type SectionView = { anchor: string | null; sort: SectionSort; all: boolean };

/** 앵커 절 목록(/tasks·/concepts)의 정렬 옵션. 분포 레일은 ANCHOR_DIST_SORTS(anchor-dist.tsx — "anchor" 추가). */
export const SECTION_SORTS: readonly SectionSort[] = ["papers", "recent"];

type Params = Record<string, string | string[] | undefined>;
const first = (raw: string | string[] | undefined) => (Array.isArray(raw) ? raw[0] : raw)?.trim();

/** searchParams → 보기 상태. ?anchor=는 readAnchorParam(옛 이름 호환) · sorts 밖 sort는 편수순 · all은 "1"만 켠다. */
export function readSectionView(sp: Params, sorts: readonly SectionSort[] = SECTION_SORTS): SectionView {
  const raw = first(sp.sort);
  const sort = sorts.find((x) => x === raw) ?? "papers";
  return { anchor: readAnchorParam(sp), sort, all: first(sp.all) === "1" };
}

/** ?sort=anchor가 뜻을 갖는가 — 앵커 하나를 골랐을 때만(전체·잔여에는 "그 앵커 비율"이 없다). */
export function anchorSortable(view: Pick<SectionView, "anchor">): boolean {
  return view.anchor != null && view.anchor !== RESIDUAL_ANCHOR.key;
}

/** 현재 보기에서 patch만 바꾼 주소 — 파라미터 순서 고정(anchor·sort·all), 기본값은 싣지 않는다(anchorPatch의 "빈 값 = 삭제" 규약). */
export function sectionHref(basePath: string, view: SectionView, patch: Partial<SectionView>): string {
  const next = { ...view, ...patch };
  // ?sort=anchor는 앵커 하나를 고른 보기에서만 뜻이 있다 — 전체·잔여로 가는 링크에서는 떨군다(편수순 기본으로).
  if (next.sort === "anchor" && !anchorSortable(next)) next.sort = "papers";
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

/** 절 안 행 정렬(새 배열). 편수순 = 편수 내림 → 이름 · 최근 사용순 = 최근 연도 내림(연도 없음은 끝) → 편수 내림 → 이름. */
export function sortSectionRows<T>(
  rows: readonly T[],
  sort: SectionSort,
  get: (row: T) => { papers: number; year: number | null; name: string },
): T[] {
  const keyed = rows.map((row) => ({ row, k: get(row) }));
  keyed.sort((a, b) => {
    if (sort === "recent") {
      const ya = a.k.year ?? -Infinity;
      const yb = b.k.year ?? -Infinity;
      if (ya !== yb) return yb - ya;
    }
    return b.k.papers - a.k.papers || cmpStr(a.k.name, b.k.name);
  });
  return keyed.map((x) => x.row);
}

const DIM = 0.45;

// 서재 칩 문법(library-filters.tsx) — 활성은 앵커 색 배경(전체는 텍스트색), 비활성은 surface·muted.
function chipStyle(active: boolean, hue: string | null, empty: boolean): CSSProperties {
  return {
    fontSize: 12,
    padding: "3px 9px",
    borderRadius: 999,
    border: `1px solid ${active && hue ? hue : "var(--border)"}`,
    background: active ? (hue ?? "var(--text)") : "var(--surface)",
    color: active ? "#0b0d10" : "var(--muted)",
    textDecoration: "none",
    whiteSpace: "nowrap",
    ...(empty ? { opacity: DIM } : {}),
  };
}

/** 가로 칩 줄 — "전체" 먼저, 이어서 chips 순서(공통·앵커 position 순·잔여). 좁은 화면의 레일 폴백이기도 하다. */
export function AnchorChipBar(props: { basePath: string; view: SectionView; total: number; chips: readonly AnchorChip[] }) {
  const { basePath, view, total, chips } = props;
  const count = (n: number) => <span style={{ marginLeft: 5, fontVariantNumeric: "tabular-nums" }}>{n}</span>;
  return (
    <nav aria-label="앵커 절" style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "0 0 12px" }}>
      <Link href={sectionHref(basePath, view, { anchor: null })} aria-current={view.anchor == null ? "page" : undefined} style={chipStyle(view.anchor == null, null, false)}>
        전체{count(total)}
      </Link>
      {chips.map((c) => {
        const active = view.anchor === c.key;
        return (
          <Link key={c.key} href={sectionHref(basePath, view, { anchor: c.key })} aria-current={active ? "page" : undefined} style={chipStyle(active, c.hue, c.count === 0)}>
            {c.name}{count(c.count)}
          </Link>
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
      <span aria-hidden style={{ width: 9, height: 9, borderRadius: 999, background: hue, flex: "0 0 auto" }} />
      <span style={{ fontSize: 15, fontWeight: 600, color: "var(--text)" }}>{name}</span>
      <span style={{ fontSize: 12, color: "var(--muted)" }}>{meta}</span>
    </div>
  );
}

const ROWS_MORE_CSS = ".anchor-rows-more > summary::-webkit-details-marker { display: none; }";

/** 절 행 목록 — 앞 limit행은 그대로, 나머지는 <details>"더 보기 N ▸"(JS 없음). */
export function SectionRows<T>({ rows, limit = SECTION_ROW_LIMIT, render }: { rows: readonly T[]; limit?: number; render: (row: T) => ReactNode }) {
  const head = rows.slice(0, limit);
  const rest = rows.slice(limit);
  return (
    <>
      {head.map((r, i) => <Fragment key={i}>{render(r)}</Fragment>)}
      {rest.length > 0 && (
        <details className="anchor-rows-more">
          {/* WebKit은 list-style로 기본 삼각형이 안 지워진다 — 레일 밖에서도 먹게 부품이 규칙을 직접 싣는다. */}
          <style>{ROWS_MORE_CSS}</style>
          <summary style={{ cursor: "pointer", listStyle: "none", fontSize: 12, color: "var(--muted)", padding: "0.4rem 0.4rem 0.4rem 17px" }}>
            더 보기 {rest.length} ▸
          </summary>
          {rest.map((r, i) => <Fragment key={i}>{render(r)}</Fragment>)}
        </details>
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
      style={{ display: "flex", width: 72, height: 6, borderRadius: 3, overflow: "hidden", background: RESIDUAL_HUE, alignSelf: "center" }}
    >
      {parts.map(({ s, i }) => (
        <span key={i} style={{ flex: `0 0 ${(s * 100).toFixed(1)}%`, background: anchors[i]?.hue ?? RESIDUAL_HUE }} />
      ))}
    </span>
  );
}

/** 레일 행 — 색점·이름·개수·60×4 논문 비율 바. 전체 행은 점·바 자리를 비워 칸만 맞춘다. */
function RailRow(props: { href: string; active: boolean; hue: string | null; name: string; count: number; share: number | null; empty: boolean }) {
  const { href, active, hue, name, count, share, empty } = props;
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      style={{
        display: "grid", gridTemplateColumns: "9px minmax(0, 1fr) auto 60px", alignItems: "center", columnGap: 8,
        padding: "4px 6px", borderRadius: 6, textDecoration: "none", fontSize: 13,
        color: active ? "var(--text)" : "var(--muted)", fontWeight: active ? 600 : 400,
        background: active ? "var(--surface)" : "transparent",
        ...(empty ? { opacity: DIM } : {}),
      }}
    >
      <span aria-hidden style={{ width: 9, height: 9, borderRadius: 999, background: hue ?? "transparent" }} />
      <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={name}>{name}</span>
      <span style={{ fontSize: 12, fontVariantNumeric: "tabular-nums" }}>{count}</span>
      {share == null ? (
        <span />
      ) : (
        <span aria-hidden style={{ display: "block", width: 60, height: 4, borderRadius: 2, background: "var(--border)", overflow: "hidden" }}>
          <span style={{ display: "block", height: "100%", width: pct(share), background: hue ?? "var(--text)" }} />
        </span>
      )}
    </Link>
  );
}

/** 앵커 관리 페이지(/anchors) 링크 — 순서·색·승격은 거기서 한다. ?from=지금 주소(레일·좁은 폭 옵션 줄 공용). */
function ManageLink({ selfPath, style }: { selfPath: string; style?: CSSProperties }) {
  return (
    <Link href={withFrom("/anchors", selfPath)} style={{ fontSize: 12, color: "var(--link)", textDecoration: "none", ...style }}>
      앵커 관리 →
    </Link>
  );
}

const SORT_LABEL: Record<SectionSort, string> = { papers: "편수순", recent: "최근 사용순", anchor: "앵커 비율순" };

/** 보기 옵션 — 정렬(sorts: 편수순 | 최근 사용순 [| 앵커 비율순])·"1편 항목 포함" 토글(showAll). 링크는 ?anchor=와 다른 옵션을 싣는다.
 *  앵커 비율순은 앵커 하나를 골랐을 때만 링크다 — 전체·잔여에서는 흐린 글자(비활성)로 선다. */
function ViewOptions(props: {
  basePath: string; view: SectionView; inline?: boolean; sorts: readonly SectionSort[]; showAll: boolean; anchorKeys: readonly string[];
}) {
  const { basePath, view, inline, sorts, showAll, anchorKeys } = props;
  // 앵커 비율순을 못 쓰는 보기(전체·잔여·모르는 키)에서는 목록이 편수순으로 물러선다 — 표시도 편수순을 현재로.
  const sortable = anchorSortable(view) && anchorKeys.includes(view.anchor!);
  const current: SectionSort = view.sort === "anchor" && !sortable ? "papers" : view.sort;
  const opt = (on: boolean): CSSProperties => ({
    color: on ? "var(--text)" : "var(--muted)", fontWeight: on ? 600 : 400, textDecoration: on ? "none" : "underline", textUnderlineOffset: 3,
  });
  return (
    <div style={{ display: "flex", flexDirection: inline ? "row" : "column", gap: inline ? 12 : 6, flexWrap: "wrap", fontSize: 12, color: "var(--muted)" }}>
      <span>
        {sorts.map((sort, i) => (
          <Fragment key={sort}>
            {i > 0 && " | "}
            {sort === "anchor" && !sortable ? (
              <span aria-disabled="true" title="앵커 하나를 고르면 켜집니다" style={{ opacity: DIM }}>{SORT_LABEL[sort]}</span>
            ) : (
              <Link href={sectionHref(basePath, view, { sort })} aria-current={current === sort ? "true" : undefined} style={opt(current === sort)}>
                {SORT_LABEL[sort]}
              </Link>
            )}
          </Fragment>
        ))}
      </span>
      {showAll && (
        <Link href={sectionHref(basePath, view, { all: !view.all })} aria-pressed={view.all} style={opt(view.all)}>
          {view.all ? "☑" : "☐"} 1편 항목 포함
        </Link>
      )}
    </div>
  );
}

const railCss = `
.anchor-rail-main { max-width: ${MAIN_W}px; }
.anchor-rail-side { display: none; }
@media (min-width: 1200px) {
  .anchor-rail-main { max-width: ${MAIN_W + RAIL_W + RAIL_GAP * 2}px; }
  .anchor-rail { display: grid; grid-template-columns: ${RAIL_W}px minmax(0, 1fr); column-gap: ${RAIL_GAP * 2}px; align-items: start; }
  .anchor-rail-side { display: block; grid-column: 1; grid-row: 1; position: sticky; top: ${NAV_BAR_H + RAIL_GAP}px; max-height: calc(100vh - ${NAV_BAR_H + RAIL_GAP * 2}px); overflow-y: auto; }
  .anchor-rail-body { grid-column: 2; grid-row: 1; min-width: 0; }
  .anchor-rail-narrow { display: none; }
}
`;

/**
 * 앵커 레일 페이지의 <main> — 폭(MAIN_W, 넓은 화면은 레일만큼 더)과 레일 CSS를 페이지 쪽에서 싣는다.
 * 그래서 AnchorRail이 서지 않는 빈 상태("아직 … 없습니다")에서도 본문 폭이 유지된다.
 */
export function AnchorRailMain({ children }: { children: ReactNode }) {
  return (
    <main className="anchor-rail-main" style={{ margin: "0 auto", padding: "1rem" }}>
      <style>{railCss}</style>
      {children}
    </main>
  );
}

const railHeading: CSSProperties = { fontSize: 11, color: "var(--muted)", textTransform: "uppercase", letterSpacing: 0.4, margin: "14px 6px 6px" };

/**
 * 두 칸 레이아웃 — 넓은 화면(1200px 이상): 왼쪽 sticky 레일(앵커 행·보기 옵션·요약 숫자·앵커 관리 링크) + 본문.
 * 좁은 화면: 레일을 숨기고 본문 위에 요약 한 줄·칩 줄·보기 옵션 한 줄(+ 앵커 관리 링크). 전환은 CSS뿐(JS 없음) — CSS는 AnchorRailMain이 싣는다.
 */
export function AnchorRail(props: {
  basePath: string;
  view: SectionView;
  total: number;
  totalPapers: number;
  chips: readonly AnchorChip[];
  summary: readonly string[];
  /** 정렬 옵션(기본 편수순 | 최근 사용순) · "1편 항목 포함" 토글 표시(기본 켬) — 분포 레일은 anchor 추가·토글 숨김. */
  sorts?: readonly SectionSort[];
  showAll?: boolean;
  children: ReactNode;
}) {
  const { basePath, view, total, totalPapers, chips, summary, children, sorts = SECTION_SORTS, showAll = true } = props;
  const selfPath = sectionHref(basePath, view, {});
  const anchorKeys = chips.map((c) => c.key);
  const share = (papers: number) => (totalPapers > 0 ? papers / totalPapers : 0);
  return (
    <div className="anchor-rail">
      <div className="anchor-rail-body">
        <div className="anchor-rail-narrow">
          <p style={{ fontSize: 12, color: "var(--muted)", margin: "0 0 8px" }}>{summary.join(" · ")}</p>
          <AnchorChipBar basePath={basePath} view={view} total={total} chips={chips} />
          <div style={{ margin: "-4px 0 14px", display: "flex", gap: 12, flexWrap: "wrap", alignItems: "baseline" }}>
            <ViewOptions basePath={basePath} view={view} inline sorts={sorts} showAll={showAll} anchorKeys={anchorKeys} />
            <ManageLink selfPath={selfPath} />
          </div>
        </div>
        {children}
      </div>
      <aside className="anchor-rail-side" aria-label="앵커 절 레일">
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
        <div style={railHeading}>보기</div>
        <div style={{ padding: "0 6px" }}>
          <ViewOptions basePath={basePath} view={view} sorts={sorts} showAll={showAll} anchorKeys={anchorKeys} />
        </div>
        <div style={railHeading}>요약</div>
        <ul style={{ listStyle: "none", margin: 0, padding: "0 6px", fontSize: 12, color: "var(--muted)", lineHeight: 1.7 }}>
          {summary.map((s) => <li key={s}>{s}</li>)}
        </ul>
        <ManageLink selfPath={selfPath} style={{ display: "block", margin: "14px 6px 0" }} />
      </aside>
    </div>
  );
}
