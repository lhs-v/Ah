"use client";

/**
 * 서재 목록(2026-11-26 — 사용자 "앵커를 눌렀을 때 리스트가 바뀌는 부분에 부하 · 정렬·출처도 논문이 많아지면서 최적화"): 칩·정렬·출처·검색 전환을
 * 브라우저 안에서만 한다. 재료(rows)는 페이지를 열 때 서버가 한 번(library-data loadLibrary — 목록이 그리는 칸만), 거르기·정렬은 library-view viewRows
 * 한 벌(서버 첫 그림도 같은 함수 — 바로 가기 ?anchor=·?sort=·?venue=·?q=가 첫 그림부터 맞는다), 주소는 replaceState로만 따라간다(새로 고침·복귀가
 * 같은 목록을 연다 — 서버를 다시 부르지 않고 기록도 쌓지 않는다). 전엔 전환마다 router.replace → 서버가 papers 전 칸(85MB)을 다시 읽고 622행을
 * 다시 그려 보냈다(실측 약 0.3초 + 117~650KB, 터널 너머는 전송이 더한다).
 * 행 모양은 옛 서버 행 그대로(① 제목·인용수 ② 앵커 별·이름·메타 줄·표지·읽기 큐·지도 상태 ③ 요약·✎·읽기 %). 반복 스타일은 클래스(ROW_CSS)로 —
 * 행마다 같은 인라인 스타일을 되풀이하면 HTML이 행당 1KB 넘게 커진다. 화면 밖 행은 content-visibility로 그리지 않는다(보일 때 그린다).
 */
import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from "react";
import RowLink from "@/app/row-link";
import RetryButton from "../retry-button";
import { PaperMetaLine } from "../ui";
import LibraryFilters, { type AreaChip, type LibraryFilterPatch, type VenueOption } from "../library-filters";
import LibraryProgress, { ContinueReading } from "../library-progress";
import LibraryMapStatus from "../library-map-status";
import QueueStateButtons from "../queue-state-buttons";
import { withFrom } from "../nav-back";
import { FS, FS_BADGE } from "../home/home-scale";
import { AnchorStar, anchorEdgeStyle } from "../anchor-star";
import { BIBLIO_ONLY } from "@/papers/no-pdf";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { activeVenue, libraryPath, viewRows, type LibraryQuery, type LibraryRow } from "./library-view";

// ready는 정상 상태라 뱃지를 달지 않는다 — 예외 상태만 시각화(정보 위계, 2026-07-13 개편).
const STATUS_BADGE: Record<string, { label: string; color: string }> = {
  processing: { label: "처리 중…", color: "var(--link)" },
  needs_review: { label: "메타데이터 확인 필요", color: "#f2994a" },
  failed: { label: "실패", color: "#e05d5d" },
};

/** 행 높이 어림(px) — 화면 밖 행의 자리(contain-intrinsic-size). 한 번 그려진 행은 브라우저가 실제 높이를 기억한다(auto). */
const ROW_EST_H = 80;

// 행 스타일 — 옛 인라인 값 그대로 클래스로 옮겼다(값을 바꾸지 않는다). 앵커 빛줄기(anchorEdgeStyle)만 행마다 색이 달라 인라인이다.
//   둘째·셋째 줄(.lib-l2)은 칸이 모자라면 접는다(2026-11-27 Reflow — 320~460에서 읽기 큐·지도 상태 단추가 줄 밖 536px에 놓여 잘렸다).
//   메타·요약 칸은 flex:1(남는 폭만)이라 넓은 화면에서는 한 줄 그대로다.
//   content-visibility는 글(article)에 — 자기 box-shadow(앵커 빛)는 잘리지 않는다(자기 그림은 담기 밖).
const ROW_CSS = `
.lib-row{display:block;text-decoration:none;color:inherit}
.lib-row>article{border-bottom:1px solid var(--border);padding:0.55rem 0.8rem;margin-bottom:0;content-visibility:auto;contain-intrinsic-size:auto ${ROW_EST_H}px}
.lib-l1{display:flex;align-items:baseline;gap:8px;min-width:0}
.lib-title{font-size:${FS[1]}px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.35;flex:1;min-width:0}
.lib-cites{font-size:${FS[0]}px;color:var(--muted);flex:0 0 auto}
.lib-l2{display:flex;flex-wrap:wrap;align-items:center;gap:2px 6px;margin-top:3px;min-width:0}
.lib-anchor{font-size:${FS[0]}px;color:var(--muted);flex:0 0 auto}
.lib-meta{flex:1;min-width:0;overflow:hidden}
.lib-badge{font-size:${FS_BADGE}px;color:var(--muted);flex:0 0 auto}
.lib-summary{font-size:${FS_BADGE}px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0}
`;

export default function LibraryList({
  rows,
  chips,
  venueOptions,
  emptyHint,
  initial,
  intro,
}: {
  rows: LibraryRow[];
  chips: AreaChip[];
  venueOptions: VenueOption[];
  emptyHint: string | null;
  // 주소의 질의(서버가 libraryQuery로 검증) — 첫 그림.
  initial: LibraryQuery;
  // 필터 바 위 자리(업로드 안내 · 처리 중 새로 고침 — 서버 부품).
  intro?: ReactNode;
}) {
  const [query, setQuery] = useState<LibraryQuery>(initial);
  // 서버가 다른 주소로 다시 그리면(메뉴의 서재 링크 · 바깥 바로 가기) 그 질의로 — useState 초기값은 마운트 때만 돈다.
  const { sort, q, anchor, venue } = initial;
  useEffect(() => setQuery((cur) => (cur.sort === sort && cur.q === q && cur.anchor === anchor && cur.venue === venue ? cur : { sort, q, anchor, venue })), [sort, q, anchor, venue]);
  // 주소가 보이는 목록을 따라간다 — replaceState(기록을 쌓지 않고 서버를 부르지 않는다 · Next가 받아 주는 정식 경로). 옛 이름(?lane=)·모르는 값은 여기서 사라진다.
  useEffect(() => {
    const path = libraryPath(query);
    if (path !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, "", path);
  }, [query]);

  // 검색은 글자마다 거른다 — 목록 다시 그리기는 미뤄도 되는 일이라(useDeferredValue) 입력이 밀리지 않는다.
  const shown = useDeferredValue(query);
  const visible = useMemo(() => viewRows(rows, shown, venueOptions), [rows, shown, venueOptions]);
  const chipOf = useMemo(() => new Map(chips.map((c) => [c.key, c])), [chips]);
  // "이어 읽기" 배너 — localStorage의 paperId를 제목으로(필터와 무관 전체).
  const titles = useMemo(() => Object.fromEntries(rows.map((r) => [r.id, r.title ?? "(제목 인식 중)"])), [rows]);
  // W2-1(?from= 규약): 서재발 링크의 from = 보이는 목록의 주소 — 복귀 시 필터·정렬이 그대로.
  const selfPath = libraryPath(shown);
  const shownVenue = activeVenue(shown.venue, venueOptions);
  const update = (patch: LibraryFilterPatch) => setQuery((cur) => ({ ...cur, ...patch }));

  return (
    <>
      {/* G-3 F(규약 2 — 목적지당 정면 진입로는 nav 1곳): "지도 →"는 출처 필터가 걸렸을 때만 — 같은 ?venue=를 지도에 그대로 운반하는 컨텍스트 링크. */}
      <p style={{ fontSize: FS[0], marginTop: 0, display: "flex", alignItems: "center", gap: 0, flexWrap: "wrap" }}>
        {shownVenue && <RowLink href={withFrom(`/graph?venue=${encodeURIComponent(shownVenue)}`, selfPath)}>이 출처를 지도에서 →</RowLink>}
        <span style={{ marginLeft: "auto", color: "var(--muted)" }}>논문 {rows.length}편</span>
      </p>
      {intro}
      <ContinueReading titles={titles} />
      {/* 출처 상태 표시·해제는 필터 바의 출처 셀렉트가 전담(구 별도 칩 줄은 중복이라 제거, 07-18 사용자). */}
      <LibraryFilters sort={query.sort} q={query.q} anchor={query.anchor} areas={chips} venue={query.venue} venueOptions={venueOptions} onChange={update} />
      {emptyHint && (
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "6px 0 10px" }}>
          {emptyHint}{" "}
          <RowLink href={withFrom("/graph", selfPath)} style={{ color: "var(--link)" }}>지도 범례 →</RowLink>
        </p>
      )}
      {rows.length === 0 && <p style={{ color: "var(--muted)" }}>아직 논문이 없습니다. 홈에서 PDF나 arXiv 번호를 올려 보세요.</p>}
      {rows.length > 0 && visible.length === 0 && <p style={{ color: "var(--muted)" }}>조건에 맞는 논문이 없습니다.</p>}
      <style>{ROW_CSS}</style>
      {visible.map((r) => (
        <Row key={r.id} r={r} chip={chipOf.get(r.anchor) ?? RESIDUAL_ANCHOR} href={withFrom(`/papers/${r.id}`, selfPath)} />
      ))}
    </>
  );
}

function Row({ r, chip, href }: { r: LibraryRow; chip: AreaChip; href: string }) {
  const badge = STATUS_BADGE[r.status];
  return (
    <RowLink href={href} className="lib-row">
      {/* 왼쪽 강조선 = 앵커 빛줄기 */}
      <article style={anchorEdgeStyle(chip.hue, 2)}>
        {/* ① 제목 1줄 ellipsis + 우측 인용수 */}
        <div className="lib-l1">
          <div className="lib-title">{r.title ?? "(제목 인식 중)"}</div>
          {r.citations != null && <span className="lib-cites">{r.citations.toLocaleString("en-US")}</span>}
        </div>
        {/* ② 별 + 앵커 이름 + 메타 줄 + 마이크로 표지(11px muted) + 읽기 큐·지도 상태 */}
        <div className="lib-l2">
          <AnchorStar hue={chip.hue} size={7} hollow={r.noPdf != null} />
          <span className="lib-anchor">{chip.name}</span>
          <span className="lib-meta">
            <PaperMetaLine first={r.first} authorCount={r.authors} year={r.date?.slice(0, 7) ?? null} venue={r.venueText} org={r.org} />
          </span>
          {/* 서지만 있는 논문(2026-11-25) — 앵커 별이 지도와 같은 속이 빈 옅은 별 + 표지 한 마디(title = 까닭·확인한 날) */}
          {r.noPdf != null && (
            <span data-no-pdf="" className="lib-badge" style={{ whiteSpace: "nowrap" }} title={r.noPdf}>
              {BIBLIO_ONLY}
            </span>
          )}
          {r.metaBadge && (
            <span className="lib-badge" style={r.metaBadge.tone === "gold" ? { color: "var(--accent-gold)" } : undefined} title="서지가 어느 경로로 붙었는지(papers.meta_source)">
              {r.metaBadge.label}
            </span>
          )}
          {r.stars > 0 && <span className="lib-badge" title="공식 저장소 스타">★{r.stars.toLocaleString("en-US")}</span>}
          {r.models > 0 && <span className="lib-badge" title="HF 모델">⬡{r.models}</span>}
          {r.comet && <span className="lib-badge" style={{ color: "var(--accent-teal)" }} title="급상승(트렌딩)">☄</span>}
          {/* 읽기 큐 액션(G-2c §4): 홈 큐와 같은 PATCH API — 주력/나중에 토글. */}
          <QueueStateButtons paperId={r.id} state={r.queueState} />
          {/* 지도 상태 컨트롤(F-1 §6.6): active↔shelved 토글·pending_entry 입장(딥링크). RowLink 내부라 클릭 전파 차단. */}
          <LibraryMapStatus paperId={r.id} status={r.mapStatus} />
        </div>
        {/* ③ 요약(tldr ?? abstract) 1줄 ellipsis + 우측 ✎N·읽기 % */}
        <div className="lib-l2">
          <span className="lib-summary">{r.summary ?? ""}</span>
          {r.highlights > 0 && <span className="lib-badge" title={`하이라이트 ${r.highlights}개`}>✎{r.highlights}</span>}
          <LibraryProgress paperId={r.id} />
        </div>
        {/* 상태 뱃지 — 예외 상태만(ready 제외) */}
        {badge && (
          <div style={{ fontSize: FS[0], marginTop: 4 }}>
            <span style={{ color: badge.color, fontWeight: 600 }}>{badge.label}</span>
            {r.status === "failed" && <RetryButton paperId={r.id} />}
          </div>
        )}
      </article>
    </RowLink>
  );
}
