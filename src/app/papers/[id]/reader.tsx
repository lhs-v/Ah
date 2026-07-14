"use client";

// 리더 2.0 React 셸 — pdfjs 직접 구동 뷰어 코어(src/viewer/pdf-doc.ts) 위에 세로 스크롤·
// 지연 렌더·페이지 이벤트를 얹는다. 참조 구현 C:\Claude\Pdfreader\js\app.js의 페이지 레이아웃·
// 스크롤 렌더 루프를 React로 포팅.
//
// 참조 구현과 의도적으로 다른 지점:
//  1) 지연 렌더 트리거: 참조는 IntersectionObserver(rootMargin)로 페이지 진입을 감지했다.
//     여기선 스크롤 이벤트 → 순수 함수 visibleWindow/renderQueue(이진탐색·집합차)로 렌더/해제
//     목록을 산출한다(테스트 가능성 우선 — 플랜 §Task2. 순수부만 TDD, DOM/pdfjs는 수동 E2E).
//  2) 레이아웃 선계산: 모든 페이지 scale=1 크기를 먼저 확보해 placeholder wrapper 높이를 정확히
//     잡는다(참조 _setDocument의 전 페이지 getPage 동형) → 스크롤바가 즉시 정확, 렌더 전에도
//     좌표가 안정. 컨테이너 폭 맞춤 고정 스케일(줌 UI는 Task 6 범위 밖).
//  3) 오버레이 장착점: 페이지마다 .reader-overlay 슬롯 div를 두고 onPageRendered로 알린다 →
//     Task 4에서 link-layer가, Task 3에서 annotation-layer가 이 슬롯·이벤트를 구독한다
//     (참조 App의 linkDiv/overlayDiv/markDiv를 단일 슬롯 + 콜백으로 통합).
//  4) 텍스트 레이어: pdfjs TextLayer를 직접 렌더(선택 가능해야 Task 3 하이라이트가 선다).
//     참조 renderPage의 TextLayer 사용과 동형.

import { useEffect, useRef, useState, useCallback } from "react";
import type { PDFPageProxy } from "pdfjs-dist";
import {
  openDocument,
  visibleWindow,
  renderQueue,
  TextLayer,
  type PdfDocHandle,
} from "@/viewer/pdf-doc";

// onPageRendered 페이로드 — 오버레이(link-layer·annotation-layer)가 구독하는 페이지 렌더 이벤트.
// viewport는 scale=1(오버레이는 % 좌표로 배치 → 줌 무관, link-layer 관례와 동일).
export type PageRenderInfo = {
  canvas: HTMLCanvasElement;
  overlayEl: HTMLDivElement;
  viewport: { width: number; height: number };
};

// onReady로 노출하는 오버레이 장착 API(Task 4 link-layer·Task 3 annotation-layer 인계).
export type ReaderApi = {
  handle: PdfDocHandle;
  numPages: number;
  /** 페이지 n(1-베이스)의 오버레이 슬롯 div — 미장착이면 null. */
  getOverlay(n: number): HTMLDivElement | null;
  /** 페이지 n의 textmap(CSS 좌표 · 핸들 캐시 위임). annotation-layer ReaderLike 계약. */
  getTextMap(n: number): ReturnType<PdfDocHandle["getTextMap"]>;
  /** scale=1 페이지 크기(레이아웃/좌표 정규화 — 핸들 위임). */
  pageSizeAt1(n: number): ReturnType<PdfDocHandle["pageSizeAt1"]>;
  /** 페이지 n 상단 기준 yRatio(0~1) 위치로 스크롤(참조 App.jumpToPage 동형). */
  scrollToPage(n: number, yRatio?: number): void;
  /** 뷰포트 비율만큼 위/아래로 부드럽게 스크롤(단축키 J/K — 참조 shortcuts.js scrollBy 동형). */
  scrollByViewport(dir: 1 | -1): void;
  /** 현재 화면 최상단 근처의 페이지(1-베이스). 단축키 ←/→ 기준·스크롤스파이 폴백. */
  currentPage(): number;
};

type PageEls = {
  wrapper: HTMLDivElement;
  canvas: HTMLCanvasElement;
  textLayer: HTMLDivElement;
  overlay: HTMLDivElement;
};

// 렌더 큐 앞뒤 여유 페이지 수(참조 rootMargin 대체 — ±2페이지 선렌더).
const RENDER_PAD = 2;
// 스크롤 렌더 재계산 스로틀(ms) — 참조 _onScroll의 120ms 병행 렌더 관례와 동형.
const SCROLL_THROTTLE = 120;

export default function Reader({
  pdfUrl,
  onReady,
  onPageRendered,
  onScrollProgress,
}: {
  pdfUrl: string;
  onReady?: (api: ReaderApi) => void;
  onPageRendered?: (pageNum: number, info: PageRenderInfo) => void;
  // 스크롤 진행 콜백(§3.6 Task 6) — 진행바·이어읽기 저장·스크롤스파이의 단일 원천.
  // ratio = scrollTop/(scrollHeight−clientHeight) 0~1, page = 최상단 근처 페이지(1-베이스).
  onScrollProgress?: (ratio: number, page: number) => void;
}) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const pagesHostRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<PdfDocHandle | null>(null);
  const pageElsRef = useRef<Map<number, PageEls>>(new Map()); // 1-베이스
  const renderedRef = useRef<Set<number>>(new Set()); // 렌더 완료(0-베이스 인덱스)
  const inFlightRef = useRef<Set<number>>(new Set()); // 렌더 진행 중(0-베이스, 중복 방지)
  const sizesRef = useRef<{ width: number; height: number }[]>([]); // scale=1 페이지 크기(0-베이스)
  const scaleRef = useRef(1); // 고정 스케일(컨테이너 폭 맞춤)
  const lastScrollRV = useRef(0);
  const onPageRenderedRef = useRef(onPageRendered);
  onPageRenderedRef.current = onPageRendered;
  const onScrollProgressRef = useRef(onScrollProgress);
  onScrollProgressRef.current = onScrollProgress;

  const [numPages, setNumPages] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  // 페이지 요소 맵 엔트리 확보 — 부모/자식 ref 실행 순서와 무관하게 안전(흰 화면 버그의 원인 제거).
  const ensurePageEls = (n: number): PageEls => {
    let e = pageElsRef.current.get(n);
    if (!e) {
      e = {} as PageEls;
      pageElsRef.current.set(n, e);
    }
    return e;
  };

  // 페이지 상단 오프셋 배열(스크롤 좌표, 0-베이스) — visibleWindow 입력. wrapper.offsetTop로 산출.
  const pageTops = useCallback((): number[] => {
    const tops: number[] = [];
    for (let i = 1; i <= numPages; i++) {
      const els = pageElsRef.current.get(i);
      tops.push(els ? els.wrapper.offsetTop : 0);
    }
    return tops;
  }, [numPages]);

  const pageHeights = useCallback((): number[] => {
    const scale = scaleRef.current;
    return sizesRef.current.map((s) => s.height * scale);
  }, []);

  // 현재 화면 최상단 근처 페이지(1-베이스) — visibleWindow의 첫 가시 페이지 + pad 보정.
  // scrollTop+100 기준(참조 toc.updateActive의 topPos 관례)으로 "지나친" 페이지를 고른다.
  const currentPageOf = useCallback((): number => {
    if (numPages === 0) return 1;
    const scroller = scrollerRef.current;
    const top = (scroller?.scrollTop ?? 0) + 100;
    const tops = pageTops();
    const heights = pageHeights();
    let page = 1;
    for (let i = 0; i < numPages; i++) {
      if (tops[i] <= top) page = i + 1;
      else break;
    }
    return page;
  }, [numPages, pageTops, pageHeights]);

  // 스크롤 진행(ratio·page)을 콜백으로 방출(진행바·이어읽기 저장·스크롤스파이 공통 원천).
  const emitProgress = useCallback(() => {
    const cb = onScrollProgressRef.current;
    const scroller = scrollerRef.current;
    if (!cb || !scroller) return;
    const max = scroller.scrollHeight - scroller.clientHeight;
    const ratio = max > 0 ? Math.min(1, Math.max(0, scroller.scrollTop / max)) : 0;
    cb(ratio, currentPageOf());
  }, [currentPageOf]);

  // 한 페이지(1-베이스 n)를 캔버스+텍스트레이어로 렌더하고 오버레이 슬롯을 알린다.
  const renderOne = useCallback(async (n: number) => {
    const handle = handleRef.current;
    const els = pageElsRef.current.get(n);
    if (!handle || !els) return;
    const idx = n - 1;
    if (renderedRef.current.has(idx) || inFlightRef.current.has(idx)) return;
    inFlightRef.current.add(idx);
    let page: PDFPageProxy;
    try {
      page = await handle.renderPage(n, els.canvas, scaleRef.current);
    } catch {
      inFlightRef.current.delete(idx);
      return;
    }
    // 렌더 진행 중 페이지가 해제/언마운트됐으면 중단(경합 방지).
    if (!pageElsRef.current.has(n)) {
      inFlightRef.current.delete(idx);
      return;
    }
    // 텍스트 레이어(선택 가능 — Task 3 하이라이트 기반). 참조 renderPage의 TextLayer 동형.
    els.textLayer.innerHTML = "";
    const viewport1 = page.getViewport({ scale: 1 });
    try {
      const tl = new TextLayer({
        textContentSource: page.streamTextContent(),
        container: els.textLayer,
        viewport: page.getViewport({ scale: scaleRef.current }),
      });
      await tl.render();
      // 선택 → 문자 오프셋 매핑을 위해 아이템 인덱스 부여(참조 구현 dataset.idx 동형).
      tl.textDivs.forEach((div, i) => {
        div.dataset.idx = String(i);
      });
    } catch {
      // 텍스트 레이어 실패는 렌더 자체를 막지 않는다(캔버스는 이미 그려짐).
    }
    renderedRef.current.add(idx);
    inFlightRef.current.delete(idx);
    // 오버레이 구독자에게 알림(viewport는 scale=1 — % 좌표 배치용).
    onPageRenderedRef.current?.(n, {
      canvas: els.canvas,
      overlayEl: els.overlay,
      viewport: { width: viewport1.width, height: viewport1.height },
    });
  }, []);

  // 화면에서 멀어진 페이지의 캔버스·레이어를 해제(메모리 — 참조 _maybeUnload 동형).
  const releaseOne = useCallback((idx: number) => {
    const n = idx + 1;
    const els = pageElsRef.current.get(n);
    if (!els || !renderedRef.current.has(idx)) return;
    els.canvas.width = 0;
    els.canvas.height = 0;
    els.textLayer.innerHTML = "";
    els.overlay.innerHTML = ""; // 오버레이도 함께 비운다(재렌더 시 재구독).
    renderedRef.current.delete(idx);
  }, []);

  // 스크롤 위치 기준 가시 창을 구해 렌더/해제(순수 스케줄러 사용).
  const syncVisible = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller || numPages === 0) return;
    const want = visibleWindow(
      scroller.scrollTop,
      scroller.clientHeight,
      pageTops(),
      pageHeights(),
      RENDER_PAD,
    );
    const { render, release } = renderQueue(renderedRef.current, want);
    for (const idx of release) releaseOne(idx);
    for (const idx of render) void renderOne(idx + 1);
  }, [numPages, pageTops, pageHeights, releaseOne, renderOne]);

  // 컨테이너 폭 맞춤 고정 스케일 산출(참조 fitWidthScale 동형 — 여백 48, 클램프 0.4~3).
  const computeScale = useCallback((): number => {
    const scroller = scrollerRef.current;
    const first = sizesRef.current[0];
    if (!scroller || !first) return 1;
    const avail = scroller.clientWidth - 48;
    return Math.max(0.4, Math.min(3, avail / first.width));
  }, []);

  // ---------------- 문서 로드(마운트/‌URL 변경 시) ----------------
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setError(null);
    renderedRef.current.clear();
    inFlightRef.current.clear();
    pageElsRef.current.clear();
    sizesRef.current = [];

    (async () => {
      let handle: PdfDocHandle;
      try {
        handle = await openDocument(pdfUrl);
      } catch (e) {
        if (!cancelled) setError((e as Error)?.message || "PDF를 열 수 없습니다");
        return;
      }
      if (cancelled) {
        handle.destroy();
        return;
      }
      handleRef.current = handle;
      // 모든 페이지 scale=1 크기 선확보(placeholder 높이 정확 — 참조 _setDocument 동형).
      const sizes = await Promise.all(
        Array.from({ length: handle.numPages }, (_, i) => handle.pageSizeAt1(i + 1)),
      );
      if (cancelled) {
        handle.destroy();
        return;
      }
      sizesRef.current = sizes;
      scaleRef.current = 1; // 초기값 — 마운트 effect에서 computeScale로 갱신.
      setNumPages(handle.numPages);
      setReady(true);
    })();

    return () => {
      cancelled = true;
      handleRef.current?.destroy();
      handleRef.current = null;
    };
  }, [pdfUrl]);

  // ---------------- 페이지 DOM 준비 후: 스케일 확정·초기 렌더·API 노출 ----------------
  useEffect(() => {
    if (!ready || numPages === 0) return;
    // wrapper들이 마운트된 뒤 폭 맞춤 스케일 확정 → wrapper 크기 반영 후 초기 가시 렌더.
    scaleRef.current = computeScale();
    // 스케일 반영된 placeholder 높이 적용(렌더 전에도 스크롤바 정확).
    for (let i = 1; i <= numPages; i++) {
      const els = pageElsRef.current.get(i);
      const size = sizesRef.current[i - 1];
      if (els && size) {
        els.wrapper.style.width = `${size.width * scaleRef.current}px`;
        els.wrapper.style.height = `${size.height * scaleRef.current}px`;
        // pdfjs TextLayer가 --scale-factor를 읽어 글리프 크기를 맞춘다.
        els.wrapper.style.setProperty("--scale-factor", String(scaleRef.current));
      }
    }
    syncVisible();

    const handle = handleRef.current;
    if (handle && onReady) {
      const api: ReaderApi = {
        handle,
        numPages,
        getOverlay: (n) => pageElsRef.current.get(n)?.overlay ?? null,
        getTextMap: (n) => handle.getTextMap(n),
        pageSizeAt1: (n) => handle.pageSizeAt1(n),
        scrollToPage: (n, yRatio = 0) => {
          const scroller = scrollerRef.current;
          const els = pageElsRef.current.get(n);
          if (!scroller || !els) return;
          const top = els.wrapper.offsetTop + els.wrapper.offsetHeight * yRatio - 40;
          scroller.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
        },
        scrollByViewport: (dir) => {
          const scroller = scrollerRef.current;
          if (!scroller) return;
          // 참조 shortcuts.js: clientHeight*0.82(맥락 유지 위해 한 화면보다 조금 덜).
          scroller.scrollBy({ top: dir * scroller.clientHeight * 0.82, behavior: "smooth" });
        },
        currentPage: () => currentPageOf(),
      };
      onReady(api);
      emitProgress(); // 초기 진행(홈 이어읽기 저장이 곧바로 최신값을 갖도록)
    }
    // computeScale/syncVisible는 안정 콜백(refs·numPages만 참조). numPages·ready·onReady로만 재실행.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, numPages, onReady]);

  // ---------------- 스크롤 → 지연 렌더(스로틀) ----------------
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    function onScroll() {
      const now = Date.now();
      if (now - lastScrollRV.current < SCROLL_THROTTLE) return;
      lastScrollRV.current = now;
      syncVisible();
      emitProgress(); // 진행바·이어읽기 저장·스크롤스파이(§3.6 Task 6)
    }
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [syncVisible, emitProgress]);

  // ---------------- 리사이즈 → 폭 맞춤 재계산·전 페이지 재렌더 ----------------
  useEffect(() => {
    if (!ready || numPages === 0) return;
    let raf = 0;
    function onResize() {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const next = computeScale();
        if (Math.abs(next - scaleRef.current) < 0.001) return;
        scaleRef.current = next;
        // 스케일 변경: 모든 렌더된 페이지 무효화(캔버스 크기가 스케일에 종속) 후 가시 재렌더.
        for (let i = 1; i <= numPages; i++) {
          const els = pageElsRef.current.get(i);
          const size = sizesRef.current[i - 1];
          if (!els || !size) continue;
          els.wrapper.style.width = `${size.width * next}px`;
          els.wrapper.style.height = `${size.height * next}px`;
          els.wrapper.style.setProperty("--scale-factor", String(next));
        }
        renderedRef.current.clear();
        inFlightRef.current.clear();
        syncVisible();
      });
    }
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
    };
  }, [ready, numPages, computeScale, syncVisible]);

  if (error) {
    return <div style={{ padding: "2rem", color: "var(--muted, #888)" }}>PDF를 열 수 없습니다: {error}</div>;
  }

  return (
    <div
      ref={scrollerRef}
      className="reader-scroller"
      style={{ position: "absolute", inset: 0, overflow: "auto", background: "var(--surface, #0c1020)" }}
    >
      <div
        ref={pagesHostRef}
        className="reader-pages"
        style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, padding: 12 }}
      >
        {Array.from({ length: numPages }, (_, i) => {
          const n = i + 1;
          const size = sizesRef.current[i];
          return (
            <div
              key={n}
              data-page={n}
              className="reader-page"
              ref={(node) => {
                if (!node) {
                  pageElsRef.current.delete(n);
                  return;
                }
                // React ref 순서: 자식 ref가 부모보다 먼저 실행된다 — 자식들이 이미 ensurePageEls로
                // 엔트리를 만들었으므로 여기선 wrapper만 채운다(순서 의존 제거 — 흰 화면 버그 수정).
                ensurePageEls(n).wrapper = node;
              }}
              style={{
                position: "relative",
                width: size ? size.width : 0,
                height: size ? size.height : 0,
                background: "#fff",
                boxShadow: "0 1px 6px rgba(0,0,0,0.4)",
              }}
            >
              <canvas
                ref={(node) => {
                  if (node) ensurePageEls(n).canvas = node;
                }}
                style={{ position: "absolute", inset: 0, display: "block", width: "100%", height: "100%" }}
              />
              {/* pdfjs TextLayer 대상(선택 가능). --scale-factor는 wrapper에 설정. */}
              <div
                className="textLayer"
                ref={(node) => {
                  if (node) ensurePageEls(n).textLayer = node;
                }}
                style={{ position: "absolute", inset: 0 }}
              />
              {/* 오버레이 슬롯 — Task 4 link-layer·Task 3 annotation-layer 장착점. */}
              <div
                className="reader-overlay"
                data-overlay-page={n}
                ref={(node) => {
                  if (node) ensurePageEls(n).overlay = node;
                }}
                style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
