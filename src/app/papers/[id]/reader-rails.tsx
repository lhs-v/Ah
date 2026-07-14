"use client";

// 리더 좌 레일(§3.6 Task 6) — 목차·검색·미니맵 3탭(접기 가능). 참조 구현
// C:\Claude\Pdfreader\js\features\{toc,search,thumbs}.js의 시멘틱을 React + reader 계약으로 포팅.
// 순수 로직(아웃라인 평탄화·번호 제목·검색 매치·스니펫)은 src/viewer/{toc,search}.ts로 분리·TDD.
//
// ── reader 계약(Task 2 인계) ────────────────────────────────────────────────
//   api.handle.doc.getOutline()           — pdfjs 아웃라인(없으면 휴리스틱 폴백)
//   api.handle.doc.getDestination/getPageIndex — dest → 페이지(문서 레벨)
//   api.getTextMap(n) / api.handle.renderPage  — 검색 인덱스·미니맵 렌더
//   api.getOverlay(n)                      — 검색 결과 본문 하이라이트 오버레이(주황 rects)
//   api.scrollToPage(n, yRatio)            — 목차/검색/미니맵 클릭 이동
//   registerPageRendered(cb)               — 검색 하이라이트를 재렌더 페이지에 재도색(참조 search.js
//                                            page-rendered 리스너 동형)
//
// 참조 구현과 의도적으로 다른 지점:
//  - 목차 dest 해석: 참조는 App.resolveDest를 toc.js가 직접 호출했다. 여기선 outlineToToc에
//    async resolver(문서 레벨 getDestination→getPageIndex)를 주입 — 순수부는 pdfjs 무관.
//  - 검색 하이라이트: 참조는 mergeLineRects 후 %로 배치. 여기선 selectionToRects(오프셋→% rect,
//    annotation-layer와 동일 함수)로 배치 — 좌표계·캐시 일원화. 색은 주황(§3.6 검색 하이라이트).
//  - 미니맵: 참조 thumbs.js의 IntersectionObserver 지연 렌더 동형 — 가시 근처만 저해상도 렌더.

import { useCallback, useEffect, useRef, useState } from "react";
import type { PDFPageProxy } from "pdfjs-dist";
import type { ReaderApi, PageRenderInfo } from "./reader";
import { outlineToToc, headingHeuristic, type TocItem, type OutlineItem } from "@/viewer/toc";
import { searchInMaps, type SearchHit, type SearchMap } from "@/viewer/search";
import { selectionToRects } from "@/viewer/annotations";

const RAIL_WIDTH = 240;
type Tab = "toc" | "search" | "minimap";

// 검색 결과 본문 하이라이트 색(주황 — 형광펜 4색과 구분되는 "검색 강조").
const SEARCH_HL_CSS = "rgba(255,150,40,0.5)";

export default function ReaderRails({
  api,
  currentPage,
  registerPageRendered,
  activate,
}: {
  api: ReaderApi;
  currentPage: number;
  registerPageRendered: (cb: (pageNum: number, info: PageRenderInfo) => void) => () => void;
  // 단축키(T 목차·F 검색)로 셸이 레일을 열고 탭을 전환하는 명령 신호(nonce 변화 시 반응).
  activate?: { tab: Tab; nonce: number } | null;
}) {
  const [tab, setTab] = useState<Tab>("toc");
  const [open, setOpen] = useState(true);

  // 셸 단축키 신호: 접혀 있으면 펼치고 지정 탭으로. nonce로만 반응(같은 탭 재요청도 펼침 보장).
  const lastNonce = useRef(0);
  useEffect(() => {
    if (!activate || activate.nonce === lastNonce.current) return;
    lastNonce.current = activate.nonce;
    setOpen(true);
    setTab(activate.tab);
  }, [activate]);

  return (
    <div
      style={{
        flex: "0 0 auto",
        width: open ? RAIL_WIDTH : 34,
        borderRight: "1px solid var(--border)",
        background: "var(--surface)",
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        overflow: "hidden",
        transition: "width 120ms ease",
      }}
    >
      {/* 탭 헤더 + 접기 토글 */}
      <div style={{ display: "flex", alignItems: "center", borderBottom: "1px solid var(--border)", flex: "0 0 auto" }}>
        {open && (
          <>
            <RailTab label="목차" active={tab === "toc"} onClick={() => setTab("toc")} />
            <RailTab label="검색" active={tab === "search"} onClick={() => setTab("search")} />
            <RailTab label="페이지" active={tab === "minimap"} onClick={() => setTab("minimap")} />
          </>
        )}
        <button
          onClick={() => setOpen((v) => !v)}
          title={open ? "레일 접기" : "레일 펼치기"}
          style={{
            marginLeft: open ? "auto" : 0,
            width: 34,
            height: 34,
            flex: "0 0 auto",
            background: "transparent",
            border: "none",
            color: "var(--muted)",
            cursor: "pointer",
            fontSize: 14,
          }}
        >
          {open ? "‹" : "›"}
        </button>
      </div>

      {/* 탭 본문 — 접힘 시 미마운트(검색/미니맵 리소스 절약). 세 탭 모두 스크롤 자기 소유. */}
      {open && (
        <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
          {tab === "toc" && <TocPanel api={api} currentPage={currentPage} />}
          {tab === "search" && <SearchPanel api={api} registerPageRendered={registerPageRendered} />}
          {tab === "minimap" && <MinimapPanel api={api} currentPage={currentPage} />}
        </div>
      )}
    </div>
  );
}

function RailTab({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      style={{
        flex: 1,
        padding: "8px 4px",
        background: "transparent",
        border: "none",
        borderBottom: active ? "2px solid var(--accent-teal)" : "2px solid transparent",
        color: active ? "var(--text)" : "var(--muted)",
        cursor: "pointer",
        fontSize: 12,
        fontWeight: active ? 600 : 400,
      }}
    >
      {label}
    </button>
  );
}

// ── 목차 탭 ────────────────────────────────────────────────────────────────
// 아웃라인 우선(getOutline) → 없으면 페이지 텍스트 줄에서 번호 제목 휴리스틱. 스크롤스파이는
// currentPage 기준으로 "지나친 마지막 항목"을 활성화(참조 toc.updateActive 동형, 간소화).
function TocPanel({ api, currentPage }: { api: ReaderApi; currentPage: number }) {
  const [items, setItems] = useState<TocItem[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const doc = api.handle.doc;
      // dest → 페이지·yRatio 해석기(문서 레벨). 참조 App.resolveDest 동형(XYZ dest의 y만 신뢰).
      const resolver = async (dest: string | unknown[] | null | undefined) => {
        if (dest == null) return null;
        try {
          const arr = typeof dest === "string" ? await doc.getDestination(dest) : dest;
          if (!arr || arr.length === 0) return null;
          const ref = arr[0] as { num: number; gen: number } | number;
          const pageIndex = typeof ref === "number" ? ref : await doc.getPageIndex(ref as never);
          const page = pageIndex + 1;
          const viewport = (await doc.getPage(page)).getViewport({ scale: 1 });
          const yPdf = typeof arr[3] === "number" ? (arr[3] as number) : viewport.height;
          const yRatio = Math.max(0, Math.min(1, (viewport.height - yPdf) / viewport.height));
          return { page, yRatio };
        } catch {
          return null;
        }
      };
      let toc: TocItem[] = [];
      try {
        const outline = (await doc.getOutline()) as OutlineItem[] | null;
        if (outline && outline.length > 0) {
          toc = await outlineToToc(outline, resolver);
        }
      } catch {
        toc = [];
      }
      // 아웃라인이 없으면 텍스트 휴리스틱(전 페이지 textmap의 줄 배열 → 번호 제목).
      if (toc.length === 0) {
        const pageTexts: { page: number; lines: string[] }[] = [];
        for (let n = 1; n <= api.numPages; n++) {
          try {
            const tm = await api.getTextMap(n);
            if (cancelled) return;
            pageTexts.push({ page: n, lines: tm.text.split("\n") });
          } catch {
            // 텍스트 없는 페이지는 건너뛴다
          }
        }
        toc = headingHeuristic(pageTexts);
      }
      if (!cancelled) setItems(toc);
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  // 스크롤스파이: page ≤ currentPage 인 마지막 항목(참조 updateActive의 "지나친 마지막" 동형).
  let activeIdx = -1;
  if (items) {
    for (let i = 0; i < items.length; i++) {
      const p = items[i].page;
      if (p != null && p <= currentPage) activeIdx = i;
    }
  }

  if (items === null) return <PanelHint text="목차를 불러오는 중…" />;
  if (items.length === 0) return <PanelHint text="이 문서에서 목차를 찾지 못했습니다." />;

  return (
    <div style={{ padding: "6px 0" }}>
      {items.map((it, i) => (
        <button
          key={i}
          onClick={() => {
            if (it.page != null) api.scrollToPage(it.page, it.yRatio ?? 0);
          }}
          disabled={it.page == null}
          title={it.page != null ? `p.${it.page}로 이동` : undefined}
          style={{
            display: "flex",
            width: "100%",
            gap: 6,
            alignItems: "baseline",
            textAlign: "left",
            background: i === activeIdx ? "rgba(255,255,255,0.06)" : "transparent",
            border: "none",
            borderLeft: i === activeIdx ? "2px solid var(--accent-teal)" : "2px solid transparent",
            color: it.page == null ? "var(--muted)" : i === activeIdx ? "var(--text)" : "var(--link)",
            cursor: it.page == null ? "default" : "pointer",
            fontSize: 12,
            padding: "5px 8px",
            paddingLeft: 8 + Math.min(it.depth, 2) * 12,
            lineHeight: 1.35,
          }}
        >
          <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {it.title}
          </span>
          {it.page != null && <span style={{ color: "var(--muted)", fontSize: 11 }}>{it.page}</span>}
        </button>
      ))}
    </div>
  );
}

// ── 검색 탭 ────────────────────────────────────────────────────────────────
// 입력 300ms 디바운스 → 전 페이지 textmap 확보(미로드 순차 로드·진행 표시) → searchInMaps →
// 결과 목록. 클릭 시 이동 + 해당 페이지 오버레이에 주황 rects. 검색어 변경 전까지 하이라이트 지속
// (페이지 재렌더 시 재도색 — 참조 search.js page-rendered 동형).
function SearchPanel({
  api,
  registerPageRendered,
}: {
  api: ReaderApi;
  registerPageRendered: (cb: (pageNum: number, info: PageRenderInfo) => void) => () => void;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [loading, setLoading] = useState<{ done: number; total: number } | null>(null);
  // 페이지별 매치(재도색용): page → [{start,end}]. 검색 실행마다 교체.
  const matchesRef = useRef<Map<number, { start: number; end: number }[]>>(new Map());
  const runIdRef = useRef(0); // 디바운스/경합 가드 — 최신 실행만 반영.

  // 한 페이지 오버레이에 현재 매치를 주황 rects로 도색(참조 paintPage 동형, 색만 주황).
  const paintSearch = useCallback(
    async (page: number) => {
      const overlay = api.getOverlay(page);
      if (!overlay) return;
      overlay.querySelectorAll(".ah-search-hl").forEach((n) => n.remove());
      const list = matchesRef.current.get(page);
      if (!list || list.length === 0) return;
      let tm;
      let size;
      try {
        [tm, size] = await Promise.all([api.getTextMap(page), api.pageSizeAt1(page)]);
      } catch {
        return;
      }
      // rect(scale=1)와 같은 좌표계의 분모 — 참조 구현 동형(리뷰 Critical).
      const pw = size.width || 1;
      const ph = size.height || 1;
      for (const m of list) {
        for (const r of selectionToRects(tm, m.start, m.end, pw, ph)) {
          const div = document.createElement("div");
          div.className = "ah-search-hl";
          div.style.position = "absolute";
          div.style.left = `${r.x * 100}%`;
          div.style.top = `${r.y * 100}%`;
          div.style.width = `${r.w * 100}%`;
          div.style.height = `${r.h * 100}%`;
          div.style.background = SEARCH_HL_CSS;
          div.style.mixBlendMode = "multiply";
          div.style.borderRadius = "1px";
          div.style.pointerEvents = "none";
          overlay.appendChild(div);
        }
      }
    },
    [api],
  );

  const repaintAll = useCallback(() => {
    for (const page of matchesRef.current.keys()) void paintSearch(page);
  }, [paintSearch]);

  // 재렌더 페이지에 검색 하이라이트 재도색(참조 search.js의 page-rendered 리스너 동형).
  useEffect(() => {
    const unsub = registerPageRendered((pageNum) => void paintSearch(pageNum));
    return unsub;
  }, [registerPageRendered, paintSearch]);

  // 이전 하이라이트를 전 페이지에서 제거(검색어 변경·비우기 시).
  const clearAllHighlights = useCallback(() => {
    for (let n = 1; n <= api.numPages; n++) {
      const overlay = api.getOverlay(n);
      overlay?.querySelectorAll(".ah-search-hl").forEach((el) => el.remove());
    }
    matchesRef.current = new Map();
  }, [api]);

  // 실제 검색 실행: 전 페이지 textmap 확보(순차·진행 표시) → searchInMaps → 매치 맵·결과 갱신·재도색.
  const run = useCallback(
    async (query: string) => {
      const myRun = ++runIdRef.current;
      clearAllHighlights();
      const needle = query.trim();
      if (needle.length < 2) {
        setHits(needle.length === 0 ? null : []);
        setLoading(null);
        return;
      }
      setLoading({ done: 0, total: api.numPages });
      const maps: SearchMap[] = [];
      for (let n = 1; n <= api.numPages; n++) {
        try {
          const tm = await api.getTextMap(n);
          maps.push({ page: n, lower: tm.lower, flat: tm.flat });
        } catch {
          // 텍스트 없는 페이지 건너뜀
        }
        if (runIdRef.current !== myRun) return; // 더 최신 검색이 시작됨 — 폐기
        setLoading({ done: n, total: api.numPages });
      }
      const found = searchInMaps(maps, needle);
      if (runIdRef.current !== myRun) return;
      // 페이지별 매치 맵 구성(재도색용).
      const byPage = new Map<number, { start: number; end: number }[]>();
      for (const h of found) {
        const arr = byPage.get(h.page) ?? [];
        arr.push({ start: h.start, end: h.end });
        byPage.set(h.page, arr);
      }
      matchesRef.current = byPage;
      setHits(found);
      setLoading(null);
      // 현재 화면에 붙어 있는(렌더된) 페이지들만 즉시 도색 — 나머지는 렌더 시 재도색.
      repaintAll();
    },
    [api, clearAllHighlights, repaintAll],
  );

  // 입력 300ms 디바운스(참조 search.js debounce(300) 동형).
  useEffect(() => {
    const t = setTimeout(() => void run(q), 300);
    return () => clearTimeout(t);
  }, [q, run]);

  // 언마운트(탭 전환·레일 접기) 시 하이라이트 정리.
  useEffect(() => {
    return () => {
      for (let n = 1; n <= api.numPages; n++) {
        api.getOverlay(n)?.querySelectorAll(".ah-search-hl").forEach((el) => el.remove());
      }
    };
  }, [api]);

  return (
    <div style={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
      <div style={{ padding: 8, borderBottom: "1px solid var(--border)", flex: "0 0 auto" }}>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          type="search"
          placeholder="문서 검색 (두 글자 이상)"
          style={{
            width: "100%",
            background: "rgba(0,0,0,.18)",
            border: "1px solid var(--border)",
            borderRadius: 6,
            color: "var(--text)",
            padding: "7px 9px",
            fontSize: 13,
            outline: "none",
            boxSizing: "border-box",
          }}
        />
      </div>
      <div style={{ padding: "4px 0" }}>
        {loading ? (
          <PanelHint text={`검색 중… (${loading.done}/${loading.total}쪽)`} />
        ) : hits === null ? (
          <PanelHint text="검색어를 입력하세요." />
        ) : hits.length === 0 ? (
          <PanelHint text={`"${q.trim()}" 검색 결과가 없습니다.`} />
        ) : (
          <>
            <div style={{ fontSize: 11, color: "var(--muted)", padding: "2px 10px 6px" }}>{hits.length}건</div>
            {hits.slice(0, 300).map((h, i) => (
              <button
                key={i}
                onClick={() => {
                  // 매치의 첫 rect y로 스크롤(참조 jumpToMatch 동형) — 실패 시 페이지 상단.
                  // selectionToRects는 pageW/pageH로 나눠 %를 내므로 scale1 페이지 크기를 준다.
                  void (async () => {
                    let yRatio = 0;
                    try {
                      const [tm, size] = await Promise.all([api.getTextMap(h.page), api.pageSizeAt1(h.page)]);
                      const rects = selectionToRects(tm, h.start, h.end, size.width, size.height);
                      if (rects[0]) yRatio = Math.max(0, rects[0].y - 0.04);
                    } catch {
                      // 페이지 상단 폴백
                    }
                    api.scrollToPage(h.page, yRatio);
                    void paintSearch(h.page);
                  })();
                }}
                style={{
                  display: "block",
                  width: "100%",
                  textAlign: "left",
                  background: "transparent",
                  border: "none",
                  borderBottom: "1px solid var(--border)",
                  color: "var(--text)",
                  cursor: "pointer",
                  fontSize: 12,
                  padding: "7px 10px",
                  lineHeight: 1.4,
                }}
              >
                <span style={{ color: "var(--muted)", marginRight: 6, fontSize: 11 }}>p.{h.page}</span>
                {h.snippet}
              </button>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

// ── 미니맵 탭 ──────────────────────────────────────────────────────────────
// 지연 썸네일(참조 thumbs.js IntersectionObserver 동형) — 보이는 근처만 저해상도 renderPage.
function MinimapPanel({ api, currentPage }: { api: ReaderApi; currentPage: number }) {
  const gridRef = useRef<HTMLDivElement | null>(null);
  const canvasRefs = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const drawnRef = useRef<Set<number>>(new Set());

  const draw = useCallback(
    async (n: number) => {
      if (drawnRef.current.has(n)) return;
      const canvas = canvasRefs.current.get(n);
      if (!canvas) return;
      drawnRef.current.add(n);
      try {
        // 미니맵은 핸들의 renderPage(페이지 단위 RenderTask 취소맵 공유)를 쓰지 않는다 — 그걸 쓰면
        // 본문 리더의 같은 페이지 렌더와 서로 취소해 캔버스가 깨진다. 페이지 프록시를 직접 렌더해
        // 독립 RenderTask로 그린다(같은 페이지의 별개 캔버스 동시 렌더는 pdfjs가 허용).
        const page = await api.handle.getPage(n);
        // 저해상도 폭 맞춤(참조 THUMB_WIDTH 132 · 레티나 2x).
        const base = page.getViewport({ scale: 1 });
        const scale = (132 / Math.max(1, base.width)) * 2;
        const viewport = page.getViewport({ scale });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext("2d", { alpha: false });
        if (!ctx) return;
        await page.render({ canvasContext: ctx, viewport }).promise;
      } catch {
        drawnRef.current.delete(n); // 실패 시 재시도 허용
      }
    },
    [api],
  );

  // IntersectionObserver — 가시 근처(rootMargin) 진입 시 렌더(참조 thumbs.js 동형).
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            const n = Number((e.target as HTMLElement).dataset.thumb);
            if (n) void draw(n);
          }
        }
      },
      { root: grid, rootMargin: "400px" },
    );
    for (const el of grid.querySelectorAll<HTMLElement>("[data-thumb]")) obs.observe(el);
    return () => obs.disconnect();
  }, [draw]);

  // 현재 페이지 썸네일을 화면에 스크롤로 노출.
  useEffect(() => {
    const btn = gridRef.current?.querySelector<HTMLElement>(`[data-thumb="${currentPage}"]`);
    btn?.scrollIntoView({ block: "nearest" });
  }, [currentPage]);

  const pages = Array.from({ length: api.numPages }, (_, i) => i + 1);
  return (
    <div ref={gridRef} style={{ display: "flex", flexDirection: "column", gap: 8, padding: 8 }}>
      {pages.map((n) => (
        <button
          key={n}
          data-thumb={n}
          onClick={() => api.scrollToPage(n, 0)}
          title={`${n}쪽으로 이동`}
          style={{
            position: "relative",
            padding: 0,
            border: n === currentPage ? "2px solid var(--accent-teal)" : "1px solid var(--border)",
            borderRadius: 4,
            background: "#fff",
            cursor: "pointer",
            overflow: "hidden",
            // 렌더 전 최소 높이(placeholder). 렌더되면 canvas 실측 비율로 높이가 잡힌다.
            minHeight: 40,
          }}
        >
          <canvas
            ref={(node) => {
              if (node) canvasRefs.current.set(n, node);
              else canvasRefs.current.delete(n);
            }}
            style={{ display: "block", width: "100%", height: "auto" }}
          />
          <span
            style={{
              position: "absolute",
              right: 3,
              bottom: 3,
              fontSize: 10,
              color: "#fff",
              background: "rgba(0,0,0,.55)",
              borderRadius: 3,
              padding: "0 4px",
            }}
          >
            {n}
          </span>
        </button>
      ))}
    </div>
  );
}

function PanelHint({ text }: { text: string }) {
  return <div style={{ padding: "12px 10px", fontSize: 12, color: "var(--muted)", lineHeight: 1.5 }}>{text}</div>;
}

export type { PageRenderInfo };
