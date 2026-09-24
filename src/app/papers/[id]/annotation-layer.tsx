"use client";

// 하이라이트 2.0 렌더·상호작용 레이어 — 4색 형광펜·선택 미니 툴바·카드 팝오버(색 변경·메모·
// AI 질문 스레드·출처 복사·삭제). 참조 구현 C:\Claude\Pdfreader\js\features\annotate.js의
// selectionInfo/paintPage/openEdit/copyQuote 시멘틱을 React + reader 계약(Task 2)으로 포팅.
//
// ── reader 계약(Task 2 인계) ────────────────────────────────────────────────
// reader(src/app/papers/[id]/reader.tsx)는 다음을 제공한다:
//   onPageRendered(n, { canvas, overlayEl, viewport })  — viewport=scale1, overlayEl은 % 배치 슬롯
//   api.handle.getTextMap(n)                             — 이미 CSS 좌표인 TextMap(오프셋↔rect)
//   api.getOverlay(n) / api.scrollToPage(n, yRatio)     — 슬롯 접근·점프
// 이 레이어는 위 계약만으로 동작한다(장착은 Task 4). 독립 렌더·재사용을 위해 props로 다음을 받는다:
//   - paperId                     : API 경로(POST/PATCH/DELETE·AI 질문·답변).
//   - initialHighlights/Answers   : 서버 초기 데이터(page.tsx가 내려줌 — viewer-shell 이관분).
//   - reader                      : ReaderLike — { getOverlay, getTextMap, scrollToPage, paperTitle }.
//   - registerPageRendered(cb)    : reader의 onPageRendered 스트림 구독 등록 → unsubscribe 반환.
//                                   (reader가 단일 콜백만 받으므로, Task 4는 셸에서 fan-out 후
//                                    이 등록 함수를 넘긴다. 등록 시점 이전에 이미 렌더된 페이지는
//                                    repaintAll가 getOverlay로 훑어 초기 도색한다.)
//
// ── 좌표·블렌드 근거 주석 ────────────────────────────────────────────────────
//  - 하이라이트 div는 % 배치(annotations.selectionToRects가 0~1 비율 산출) → 줌 무관.
//  - 블렌드는 mix-blend-mode: multiply 유지. PDF 캔버스는 흰 배경이라(리더 페이지 배경 #fff)
//    multiply가 형광펜처럼 아래 글자를 남긴다. 다크 배경이라면 screen이 맞지만, 여기 페이지
//    바탕은 항상 흰색이므로 multiply가 옳다(참조 구현 .hl 블렌드 동형).

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { TextMap } from "@/viewer/textmap";
import { selectionToRects, hitTest, type HighlightRects } from "@/viewer/annotations";
import { HIGHLIGHT_COLORS, type HighlightColor } from "@/highlights/service";
import { placeInPage } from "./citation-popover";

// ── 서버 행 형태(page.tsx가 내려주는 신 모델 · viewer-shell HighlightRow 대체) ──
export type HighlightRow = {
  id: string;
  page: number;
  // 신 모델 jsonb: HighlightRects. 구 rph 행은 Task 3 삭제됨 — position은 항상 신형.
  position: HighlightRects;
  selectedText: string;
  color: HighlightColor;
  comment: string | null;
};

export type AnswerRow = {
  id: string;
  highlightId: string;
  question: string;
  answer: string;
  provider: string;
  model: string;
};

export type PageRenderInfo = {
  canvas: HTMLCanvasElement;
  overlayEl: HTMLDivElement;
  viewport: { width: number; height: number };
};

// reader가 노출하는 최소 계약(Task 2 ReaderApi의 부분집합 — 테스트·독립 렌더 용이).
export type ReaderLike = {
  getOverlay(n: number): HTMLElement | null;
  getTextMap(n: number): Promise<TextMap>;
  scrollToPage(n: number, yRatio?: number): void;
  pageSizeAt1(n: number): Promise<{ width: number; height: number }>;
  paperTitle?: string;
};

// 색상 팔레트(참조 구현 COLORS). multiply 블렌드에서 형광펜처럼 보이는 채도.
// export: 외부에서 하이라이트 실색 참조 가능 — 하드코드 4색 제거(M1).
//   (구 소비처 revisit-card는 G-3 홈 재구성으로 삭제 — 실색 단일 원천 지위는 유지.)
export const HIGHLIGHT_COLOR_CSS: Record<HighlightColor, string> = {
  yellow: "#ffe14d",
  green: "#8ff08a",
  pink: "#ff9ecf",
  blue: "#8fc4ff",
};
const COLOR_LABEL: Record<HighlightColor, string> = {
  yellow: "노랑",
  green: "초록",
  pink: "분홍",
  blue: "파랑",
};

// ── 선택 → 페이지·문자 오프셋 매핑(참조 구현 selectionInfo + reader 텍스트레이어 계약) ──
// reader의 textLayer는 각 textDiv에 dataset.idx(아이템 인덱스)를 부여한다(Task 2). 브라우저
// Selection의 anchor/focus 노드에서 이 idx를 읽어 textmap 아이템 → 문자 오프셋으로 환산한다.
// idx를 못 찾으면(레이어 밖) anchorText 대조로 fallback(참조 구현 text 대조 방식).
type SelInfo = {
  page: number;
  start: number;
  end: number;
  text: string;
  // 선택 끝 rect(뷰포트 px) — 미니 툴바 배치 기준(참조 구현 endRect).
  endRect: DOMRect;
};

function pageOfNode(node: Node | null): number | null {
  const elNode = node?.nodeType === 1 ? (node as Element) : node?.parentElement ?? null;
  const pageEl = elNode?.closest("[data-page]");
  const n = pageEl ? Number((pageEl as HTMLElement).dataset.page) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

// textLayer div(dataset.idx 보유)에서 아이템 인덱스를 찾는다. 텍스트 노드면 부모로 올라간다.
function itemIndexOfNode(node: Node | null): number | null {
  let el: Element | null = node?.nodeType === 1 ? (node as Element) : node?.parentElement ?? null;
  while (el) {
    const idx = (el as HTMLElement).dataset?.idx;
    if (idx !== undefined) {
      const n = Number(idx);
      return Number.isFinite(n) ? n : null;
    }
    el = el.parentElement;
  }
  return null;
}

// 선택을 페이지·문자 오프셋으로 환산. tm은 해당 페이지 textmap(이미 로드된 것만 — 소비자가 보장).
function selectionToOffsets(sel: Selection, tm: TextMap): SelInfo | null {
  if (sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  const page = pageOfNode(range.startContainer);
  const endPage = pageOfNode(range.endContainer);
  if (!page || page !== endPage) return null; // 페이지 걸침은 미지원(참조 구현 동형)
  const text = sel.toString().replace(/\s+/g, " ").trim();
  if (!text) return null;

  const aIdx = itemIndexOfNode(range.startContainer);
  const fIdx = itemIndexOfNode(range.endContainer);
  let start: number;
  let end: number;
  if (aIdx !== null && fIdx !== null && tm.items[aIdx] && tm.items[fIdx]) {
    // 아이템 인덱스 + 노드 내 offset으로 문자 오프셋 산출. anchor/focus 순서 보정.
    const s0 = tm.items[aIdx].start + Math.min(range.startOffset, tm.items[aIdx].str.length);
    const e0 = tm.items[fIdx].start + Math.min(range.endOffset, tm.items[fIdx].str.length);
    start = Math.min(s0, e0);
    end = Math.max(s0, e0);
  } else {
    // fallback: flat에서 선택 텍스트 지문 검색(참조 구현 anchorText 대조 동형).
    const found = tm.flat.toLowerCase().indexOf(text.toLowerCase());
    if (found < 0) return null;
    start = found;
    end = found + text.length;
  }
  if (end <= start) return null;
  return { page, start, end, text, endRect: range.getBoundingClientRect() };
}

// ── 페이지 도색(참조 구현 paintPage 동형 — 오버레이 슬롯에 % div) ──────────────
function paintOverlay(overlay: HTMLElement, page: number, annots: HighlightRow[]) {
  overlay.querySelectorAll(".ah-hl").forEach((n) => n.remove());
  for (const a of annots) {
    if (a.position.page !== page) continue;
    a.position.rects.forEach((r, ri) => {
      const div = document.createElement("div");
      div.className = "ah-hl";
      div.dataset.id = a.id;
      // I1: 첫 rect에만 딥링크 앵커 id 부여 — /papers/{id}#hl-{hlId} 재방문 딥링크.
      if (ri === 0) div.id = `hl-${a.id}`;
      div.style.position = "absolute";
      div.style.left = `${r.x * 100}%`;
      div.style.top = `${r.y * 100}%`;
      div.style.width = `${r.w * 100}%`;
      div.style.height = `${r.h * 100}%`;
      div.style.background = HIGHLIGHT_COLOR_CSS[a.color] ?? HIGHLIGHT_COLOR_CSS.yellow;
      div.style.mixBlendMode = "multiply"; // 흰 페이지 배경 위 형광펜(근거: 파일 상단 주석)
      div.style.borderRadius = "1px";
      div.style.pointerEvents = "none"; // 오버레이는 이벤트 투과 — 클릭은 페이지 히트테스트로
      overlay.appendChild(div);
    });
  }
}

// ── 카드/툴바 화면 배치(뷰포트 클램프 — link-layer place 산식과 동형) ─────────
function placeBelow(anchor: { left: number; bottom: number; top: number }, w: number, h: number) {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
  const vh = typeof window !== "undefined" ? window.innerHeight : 768;
  const left = Math.min(Math.max(8, anchor.left), vw - w - 8);
  let top = anchor.bottom + 8;
  if (top + h > vh - 10) top = Math.max(8, anchor.top - h - 8);
  return { left, top };
}

// ── 선택 미니 툴바 상태 (재구성: 표시 시점에 선택을 완전 캡처) ──────────────────
// 사용자 실증 결함(✎·❝ 먹통)의 근본 원인은 액션 시점에 라이브 window.getSelection()·toolbar
// state를 재조회한 데 있었다. 버튼이 포커스를 옮기거나(✎ textarea) 활성화를 잃으면(❝ clipboard)
// selectionchange가 toolbar를 null로 만들고, 액션의 `if (!toolbar) return`이 조용히 무산됐다.
// 재구성 원칙(참조 annotate.js pendingSel 동형): 표시 시점에 {page,start,end,text,rects}를 확정
// 캡처하고, 모든 툴바 액션은 이 캡처본만 인자로 받아 사용한다(라이브 selection 재조회 금지).
// tm(TextMap)도 함께 캡처해 rect 산출을 캡처 시 좌표계로 고정한다.
type ToolbarState = { sel: SelInfo; tm: TextMap; anchor: { left: number; bottom: number; top: number } };
// 카드 팝오버 상태 — 클릭한 하이라이트 + 페이지 상대 앵커 + 초기 포커스 모드.
// 앵커(문서와 함께 스크롤 — 사용자 피드백): 하이라이트 첫 rect의 페이지 상대 비율(0~1). 카드를
// 그 페이지 오버레이 슬롯에 포털해 absolute % 배치하면 뷰포트 fixed가 아니라 문서를 따라 스크롤한다.
// mode: "note"=메모 입력에 포커스(✎ 플로우), "ask"=AI 입력에 포커스(💬 플로우), null=기본(발췌만).
// "explain"(G-2d 기능 3): ❓해설 원클릭 플로우 — 입력 없이 선택 스팬+주변 문맥(±600자,
// 캡처된 textmap flat 재사용)으로 즉시 해설을 요청해 AI 답변 카드 문법으로 보여준다.
type CardMode = "note" | "ask" | "explain" | null;
type CardAnchor = { page: number; xRatio: number; yRatio: number; hRatio: number };
type CardState = { id: string; anchor: CardAnchor; mode: CardMode; explainCtx?: string };

// 해설 문맥: 선택 스팬 앞뒤 ±600자(같은 페이지 textmap flat) — 구절 해설에 필요한 만큼만(호출은 전역 정책의 claude/codex).
const EXPLAIN_CTX_CHARS = 600;
export function explainContextOf(flat: string, start: number, end: number): string {
  return flat.slice(Math.max(0, start - EXPLAIN_CTX_CHARS), Math.min(flat.length, end + EXPLAIN_CTX_CHARS));
}

export default function AnnotationLayer({
  paperId,
  initialHighlights,
  initialAnswers,
  reader,
  registerPageRendered,
  onHighlightsChange,
  registerDelete,
}: {
  paperId: string;
  initialHighlights: HighlightRow[];
  initialAnswers: AnswerRow[];
  reader: ReaderLike;
  registerPageRendered: (cb: (pageNum: number, info: PageRenderInfo) => void) => () => void;
  // 수정 1: 이 레이어가 하이라이트 상태의 단일 원천 — items 변경마다 상위 라이브 미러에 통지하고,
  // 삭제 함수를 상위 슬롯에 등록해 정보 탭이 재사용(중복 fetch 없이 본문 도색·목록 동시 반영).
  onHighlightsChange?: (list: HighlightRow[]) => void;
  registerDelete?: (fn: (id: string) => void) => void;
}) {
  const [items, setItems] = useState<HighlightRow[]>(initialHighlights);
  const [answers, setAnswers] = useState<AnswerRow[]>(initialAnswers);
  const [toolbar, setToolbar] = useState<ToolbarState | null>(null);
  const [card, setCard] = useState<CardState | null>(null);
  // paintOverlay가 최신 items를 보게 하는 ref(이벤트 콜백은 클로저 고정 방지).
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const readerRef = useRef(reader);
  readerRef.current = reader;
  // ✎ 메모 플로우가 쓰는 "직전 사용 색"(스와치 클릭 시 갱신, 기본 노랑) — 스펙 요구.
  const lastColorRef = useRef<HighlightColor>("yellow");

  // 렌더된(또는 렌더될) 페이지 오버레이 재도색 — items 변경·페이지 렌더 시.
  const repaintPage = useCallback((page: number) => {
    const overlay = readerRef.current.getOverlay(page);
    if (overlay) paintOverlay(overlay, page, itemsRef.current);
  }, []);

  // items가 바뀌면 관련 페이지 전부 다시 칠한다(현재 화면에 붙은 오버레이만 — 없으면 무시).
  useEffect(() => {
    const pages = new Set(items.map((h) => h.position.page));
    for (const p of pages) repaintPage(p);
  }, [items, repaintPage]);

  // 수정 1: items 변경마다 상위 라이브 미러에 통지(정보 탭 목록·카운트가 즉시 반영). 콜백은 ref로
  // 봐 재구독을 피하고, initialHighlights 최초 세팅(=props와 동일)도 미러가 최신을 갖도록 한 번 흘린다.
  const onHighlightsChangeRef = useRef(onHighlightsChange);
  onHighlightsChangeRef.current = onHighlightsChange;
  useEffect(() => {
    onHighlightsChangeRef.current?.(items);
  }, [items]);

  // reader 페이지 렌더 스트림 구독 — 새로 렌더된 페이지 오버레이를 즉시 도색.
  useEffect(() => {
    const unsub = registerPageRendered((pageNum) => repaintPage(pageNum));
    return unsub;
  }, [registerPageRendered, repaintPage]);

  // ── 선택 → 미니 툴바 ───────────────────────────────────────────────────────
  useEffect(() => {
    let raf = 0;
    async function onUp() {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        setToolbar(null);
        return;
      }
      const page = pageOfNode(sel.getRangeAt(0).startContainer);
      if (!page) {
        setToolbar(null);
        return;
      }
      let tm: TextMap;
      try {
        tm = await readerRef.current.getTextMap(page);
      } catch {
        return;
      }
      const info = selectionToOffsets(sel, tm);
      if (!info) {
        setToolbar(null);
        return;
      }
      setToolbar({
        sel: info,
        tm,
        anchor: { left: info.endRect.left, bottom: info.endRect.bottom, top: info.endRect.top },
      });
    }
    function scheduleUp() {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => void onUp());
    }
    function onSelectionChange() {
      if (window.getSelection()?.isCollapsed) setToolbar(null);
    }
    document.addEventListener("pointerup", scheduleUp);
    document.addEventListener("selectionchange", onSelectionChange);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("pointerup", scheduleUp);
      document.removeEventListener("selectionchange", onSelectionChange);
    };
  }, []);

  // ── 하이라이트 클릭(히트테스트) → 카드 팝오버 ─────────────────────────────
  // 오버레이 div는 pointerEvents:none이라(선택 방해 방지) 페이지 클릭 좌표로 히트테스트한다
  // (참조 구현 document click 핸들러 동형). 페이지 요소[data-page] 기준 % 좌표로 환산.
  useEffect(() => {
    function onClick(e: MouseEvent) {
      const target = e.target as Element | null;
      // 카드/툴바 내부 클릭은 통과.
      if (target?.closest("[data-ah-card]") || target?.closest("[data-ah-toolbar]")) return;
      // 텍스트 선택 중이면 히트테스트 안 함(드래그 종료 처리와 충돌 방지).
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return;
      const pageEl = target?.closest<HTMLElement>("[data-page]");
      if (!pageEl) {
        setCard(null);
        return;
      }
      const page = Number(pageEl.dataset.page);
      const pr = pageEl.getBoundingClientRect();
      if (pr.width === 0 || pr.height === 0) return;
      const xPct = (e.clientX - pr.left) / pr.width;
      const yPct = (e.clientY - pr.top) / pr.height;
      // pad ≈ 2 CSS px를 % 로 환산(참조 구현 pad=2px 동형).
      const pad = 2 / pr.height;
      const annots = itemsRef.current.map((h) => ({ id: h.id, page: h.position.page, rects: h.position.rects }));
      const id = hitTest(annots, page, xPct, yPct, pad);
      if (id) {
        const hit = itemsRef.current.find((h) => h.id === id)!;
        // 카드 앵커: 첫 rect의 페이지 상대 비율(rects는 이미 0~1). 페이지 오버레이에 포털해 스크롤 동행.
        const r0 = hit.position.rects[0];
        setCard({
          id,
          anchor: { page: hit.position.page, xRatio: r0?.x ?? 0, yRatio: r0?.y ?? 0, hRatio: r0?.h ?? 0 },
          mode: null,
        });
      } else {
        setCard(null);
      }
    }
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  // Esc / 외부 클릭으로 카드 닫기(참조 구현 keydown/pointerdown 동형).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setCard(null);
        setToolbar(null);
      }
    }
    function onDown(e: PointerEvent) {
      const t = e.target as Element | null;
      if (t?.closest("[data-ah-card]") || t?.closest("[data-ah-toolbar]")) return;
      // 카드 밖 pointerdown → 닫기(하이라이트 재클릭은 click 핸들러가 새 카드를 연다).
      setCard(null);
    }
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, []);

  // ── 저장/수정/삭제 API ────────────────────────────────────────────────────
  // 재구성: 선택 캡처본(sel·tm)을 인자로 받는다. 툴바 액션 핸들러가 표시 시점에 확정한 캡처를
  // 넘기므로, 이 콜백은 라이브 selection·toolbar state에 의존하지 않는다(스테일 클로저·조용한
  // 무산 제거). openCard: 생성 직후 카드를 어느 모드로 열지("note"=메모 포커스, "ask"=AI 포커스,
  // null=열지 않음).
  const createHighlight = useCallback(
    async (
      sel: SelInfo,
      tm: TextMap,
      color: HighlightColor,
      openCard: CardMode,
    ) => {
      // rect(scale=1)와 같은 좌표계의 분모 — 참조 구현 동형(리뷰 Critical).
      // getTextMap의 rect는 scale=1 px 기준이므로 분모도 scale=1 페이지 크기를 써야 한다.
      let rects: HighlightRects["rects"];
      try {
        const size = await readerRef.current.pageSizeAt1(sel.page);
        const pw = size.width || 1;
        const ph = size.height || 1;
        rects = selectionToRects(tm, sel.start, sel.end, pw, ph);
      } catch (err) {
        console.warn("[annotation] 하이라이트 생성 실패 — 페이지 크기 조회 오류", err);
        return;
      }
      if (!rects.length) {
        console.warn("[annotation] 하이라이트 생성 무산 — 캡처 선택의 rect 산출 실패", sel);
        return;
      }
      const position: HighlightRects = { page: sel.page, rects, anchorText: sel.text.slice(0, 300) };
      const optimisticId = `tmp-${Date.now()}`;
      const optimistic: HighlightRow = {
        id: optimisticId,
        page: sel.page,
        position,
        selectedText: sel.text.slice(0, 1000),
        color,
        comment: null,
      };
      setItems((prev) => [...prev, optimistic]);
      // 캡처본을 이미 확보했으므로 여기서 선택을 해제·툴바를 닫아도 액션 데이터는 안전하다.
      window.getSelection()?.removeAllRanges();
      setToolbar(null);
      let res: Response;
      try {
        res = await fetch(`/api/papers/${paperId}/highlights`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            page: sel.page,
            position,
            selectedText: sel.text.slice(0, 1000),
            color,
          }),
        });
      } catch (err) {
        console.warn("[annotation] 하이라이트 저장 네트워크 오류 — 롤백", err);
        setItems((prev) => prev.filter((h) => h.id !== optimisticId));
        return;
      }
      if (res.ok) {
        const row = (await res.json()) as HighlightRow;
        setItems((prev) => prev.map((h) => (h.id === optimisticId ? row : h)));
        if (openCard) {
          // 페이지 상대 비율 앵커(rects는 0~1) — 오버레이에 포털해 문서와 함께 스크롤.
          const r0 = position.rects[0];
          setCard({
            id: row.id,
            mode: openCard,
            anchor: { page: sel.page, xRatio: r0?.x ?? 0, yRatio: r0?.y ?? 0, hRatio: r0?.h ?? 0 },
            // ❓해설: 카드가 마운트 즉시 해설을 요청할 문맥(캡처된 tm 기준 — 라이브 재조회 없음).
            explainCtx: openCard === "explain" ? explainContextOf(tm.flat, sel.start, sel.end) : undefined,
          });
        }
      } else {
        // 실패 롤백.
        console.warn("[annotation] 하이라이트 저장 실패 — 롤백", res.status);
        setItems((prev) => prev.filter((h) => h.id !== optimisticId));
      }
    },
    [paperId],
  );

  const changeColor = useCallback(async (id: string, color: HighlightColor) => {
    setItems((prev) => prev.map((h) => (h.id === id ? { ...h, color } : h)));
    await fetch(`/api/highlights/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ color }),
    }).catch(() => {});
  }, []);

  const saveComment = useCallback(async (id: string, comment: string) => {
    setItems((prev) => prev.map((h) => (h.id === id ? { ...h, comment } : h)));
    await fetch(`/api/highlights/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ comment }),
    }).catch(() => {});
  }, []);

  const removeHighlight = useCallback(async (id: string) => {
    const res = await fetch(`/api/highlights/${id}`, { method: "DELETE" });
    if (res.ok || res.status === 404) {
      setItems((prev) => prev.filter((h) => h.id !== id));
      setAnswers((prev) => prev.filter((a) => a.highlightId !== id));
      setCard(null);
    }
  }, []);

  // 수정 1: 정보 탭 행 삭제가 이 레이어의 삭제 경로(DELETE + 도색·목록·카드 단일 원천 갱신)를
  // 재사용하도록 removeHighlight를 상위 슬롯에 등록(중복 fetch 코드 금지). removeHighlight는 안정 참조.
  const registerDeleteRef = useRef(registerDelete);
  registerDeleteRef.current = registerDelete;
  useEffect(() => {
    registerDeleteRef.current?.((id) => void removeHighlight(id));
  }, [removeHighlight]);

  // 인용문 복사 — 카드의 "인용문 복사" 텍스트 버튼(❝의 새 집)이 호출. 성공 여부를 반환해
  // 버튼이 "복사됨 ✓" 피드백을 신뢰성 있게 표시하게 한다(조용한 실패 금지 — 실패 시 콘솔 경고).
  const copyQuote = useCallback(async (text: string, page: number): Promise<boolean> => {
    const title = readerRef.current.paperTitle || "문서";
    const quote = `"${text.trim()}" — ${title}, p.${page}`;
    try {
      if (!navigator.clipboard) throw new Error("clipboard API 미지원");
      await navigator.clipboard.writeText(quote);
      return true;
    } catch (err) {
      console.warn("[annotation] 인용문 복사 실패", err);
      return false;
    }
  }, []);

  const selected = card ? items.find((h) => h.id === card.id) ?? null : null;

  return (
    <>
      {toolbar && (
        <SelectionToolbar
          anchor={toolbar.anchor}
          // 모든 액션은 표시 시점 캡처(toolbar.sel·toolbar.tm)만 사용 — 라이브 selection 재조회 없음.
          // 스와치: 즉시 하이라이트(그 색) + 직전 색 기록, 카드는 열지 않음.
          onColor={(c) => {
            lastColorRef.current = c;
            void createHighlight(toolbar.sel, toolbar.tm, c, null);
          }}
          // ✎: 직전 사용 색(기본 노랑)으로 하이라이트 + 카드를 메모 편집 모드로 오픈.
          onNote={() => void createHighlight(toolbar.sel, toolbar.tm, lastColorRef.current, "note")}
          // 💬: 하이라이트 + 카드를 AI 입력 포커스로 오픈.
          onAsk={() => void createHighlight(toolbar.sel, toolbar.tm, lastColorRef.current, "ask")}
          // ❓: 하이라이트 + 즉시 해설(입력 없음 — 💬와 구분되는 원클릭).
          onExplain={() => void createHighlight(toolbar.sel, toolbar.tm, lastColorRef.current, "explain")}
        />
      )}
      {selected && card && (
        // 카드를 하이라이트가 속한 페이지 박스(오버레이의 부모 wrapper)에 포털 — 문서와 함께 스크롤.
        // 대상 페이지가 언마운트(문서 교체·numPages 변경)되면 PagePortal이 카드를 닫는다(고아 방지).
        <PagePortal getOverlay={(n) => readerRef.current.getOverlay(n)} page={card.anchor.page} onGone={() => setCard(null)}>
          <HighlightCard
            key={selected.id}
            paperId={paperId}
            highlight={selected}
            anchor={card.anchor}
            initialMode={card.mode}
            explainCtx={card.explainCtx}
            answers={answers.filter((a) => a.highlightId === selected.id)}
            onColor={(c) => {
              lastColorRef.current = c;
              void changeColor(selected.id, c);
            }}
            onComment={(v) => void saveComment(selected.id, v)}
            onCopy={() => copyQuote(selected.selectedText, selected.page)}
            onDelete={() => void removeHighlight(selected.id)}
            onJump={() => {
              const r0 = selected.position.rects[0];
              readerRef.current.scrollToPage(selected.position.page, r0 ? r0.y : 0);
            }}
            onAnswerSaved={(row) => setAnswers((prev) => [...prev, row])}
            onAnswerRemoved={(aid) => setAnswers((prev) => prev.filter((a) => a.id !== aid))}
            onClose={() => setCard(null)}
          />
        </PagePortal>
      )}
    </>
  );
}

// ── 페이지 박스 포털 ─────────────────────────────────────────────────────────────
// 하이라이트가 속한 페이지의 오버레이 슬롯 부모(=reader wrapper, position:relative)에 children을
// 포털한다 → 카드가 문서와 함께 스크롤. 오버레이는 페이지 해제 시 innerHTML이 비워지지만 wrapper는
// numPages 동안 유지되므로 wrapper에 붙인다. 대상 페이지가 언마운트되면 getOverlay가 null → onGone.
function PagePortal({
  getOverlay,
  page,
  onGone,
  children,
}: {
  getOverlay: (n: number) => HTMLElement | null;
  page: number;
  onGone: () => void;
  children: ReactNode;
}) {
  const overlay = getOverlay(page);
  const host = overlay?.parentElement ?? null;
  useEffect(() => {
    if (!host) onGone();
  }, [host, onGone]);
  if (!host) return null;
  return createPortal(children, host);
}

// ── 선택 미니 툴바 (재구성) ──────────────────────────────────────────────────
// 구성: [노랑][초록][분홍][파랑] 4스와치 · ✎ 메모 · 💬 AI 질문. ❝ 복사는 제거(용도 불명·오인
// 유발 — 사용자 실증) → 카드의 "인용문 복사" 텍스트 버튼으로 이사했다.
//
// 먹통 재발 방지의 핵심: 모든 버튼에 onPointerDown={e => e.preventDefault()}를 건다(참조
// annotate.js는 컨테이너 1곳에만 걸지만, ✎처럼 카드 오픈으로 포커스가 옮겨가는 액션까지
// 확실히 선택·포커스를 보존하려면 버튼 단위가 안전하다). preventDefault는 mousedown이 유발하는
// 브라우저의 텍스트 선택 해제·포커스 이동을 원천 차단한다. 액션 자체는 상위가 넘겨준 캡처본으로
// 동작하므로(이 컴포넌트는 라이브 selection을 만지지 않음) 이중으로 안전하다.
//
// 이 툴바에는 더 이상 내부 상태(noteMode 등)가 없다. 메모 입력은 카드가 담당한다(✎ → 카드 오픈).
function SelectionToolbar({
  anchor,
  onColor,
  onNote,
  onAsk,
  onExplain,
}: {
  anchor: { left: number; bottom: number; top: number };
  onColor: (c: HighlightColor) => void;
  onNote: () => void;
  onAsk: () => void;
  onExplain: () => void;
}) {
  // 4스와치(24) + 구분선 + ✎ · 💬 · ❓ → 대략 380px. 배치 폭 근사.
  const pos = placeBelow(anchor, 380, 44);
  return (
    <div
      data-ah-toolbar
      // 컨테이너에도 유지(스와치 사이 여백 등 버튼 밖 영역의 mousedown 대비).
      onPointerDown={(e) => e.preventDefault()}
      style={{
        position: "fixed",
        left: pos.left,
        top: pos.top,
        zIndex: 2147483000,
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "8px 10px",
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        boxShadow: "0 4px 16px rgba(0,0,0,.4)",
      }}
    >
      {HIGHLIGHT_COLORS.map((c) => (
        <button
          key={c}
          title={`${COLOR_LABEL[c]} 형광펜`}
          // 각 버튼에도 걸어 선택 해제를 원천 차단(재구성 핵심).
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => onColor(c)}
          style={{
            width: 24,
            height: 24,
            borderRadius: "50%",
            border: "1px solid rgba(0,0,0,.25)",
            background: HIGHLIGHT_COLOR_CSS[c],
            cursor: "pointer",
            padding: 0,
          }}
        />
      ))}
      <span style={{ width: 1, height: 22, background: "var(--border)" }} />
      {/* ✎ 메모: 하이라이트(직전 색) 생성 + 카드를 메모 편집 모드로 오픈 */}
      <LabeledButton title="하이라이트 + 메모 작성" onClick={onNote} icon="✎" label="메모" />
      {/* 💬 AI: 하이라이트 생성 + 카드를 AI 질문 포커스로 오픈 */}
      <LabeledButton title="AI에게 질문" onClick={onAsk} icon="💬" label="AI" />
      {/* ❓ 해설(G-2d): 입력 없이 원클릭 — 선택 구절+주변 문맥으로 즉시 해설 */}
      <LabeledButton title="선택 구절 즉시 해설" onClick={onExplain} icon="❓" label="해설" />
    </div>
  );
}

// 아이콘 + 텍스트 라벨 버튼(툴팁만으론 오인되는 문제 회피). onPointerDown preventDefault 내장.
function LabeledButton({ title, onClick, icon, label }: { title: string; onClick: () => void; icon: string; label: string }) {
  return (
    <button
      title={title}
      onPointerDown={(e) => e.preventDefault()}
      onClick={onClick}
      style={{
        height: 28,
        borderRadius: 6,
        border: "1px solid var(--border)",
        background: "transparent",
        color: "var(--text)",
        cursor: "pointer",
        fontSize: 13,
        lineHeight: 1,
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        padding: "0 10px",
        whiteSpace: "nowrap",
      }}
    >
      <span aria-hidden>{icon}</span>
      <span>{label}</span>
    </button>
  );
}

// ── 하이라이트 카드 팝오버 ──────────────────────────────────────────────────
// 색 변경 스와치 · 메모 인라인 편집(borderless, blur 저장) · AI 질문 스레드(입력1줄+답변 목록)
// · 출처 복사 · 2단계 삭제. "텍스트박스 싼 느낌" 금지 — 토큰·아이콘·여백·그림자로 카드 품질.
function HighlightCard({
  paperId,
  highlight,
  anchor,
  initialMode,
  explainCtx,
  answers,
  onColor,
  onComment,
  onCopy,
  onDelete,
  onJump,
  onAnswerSaved,
  onAnswerRemoved,
  onClose,
}: {
  paperId: string;
  highlight: HighlightRow;
  // 페이지 상대 앵커(0~1) — 카드는 페이지 오버레이 안 absolute % 배치(문서와 함께 스크롤).
  anchor: CardAnchor;
  // 오픈 시 초기 포커스 대상: "note"=메모 textarea, "ask"=AI 입력, "explain"=즉시 해설 발화,
  // null=포커스 없음(발췌만).
  initialMode: CardMode;
  // "explain" 모드의 주변 문맥(±600자) — 캡처 시점에 확정(라이브 재조회 없음).
  explainCtx?: string;
  answers: AnswerRow[];
  onColor: (c: HighlightColor) => void;
  onComment: (v: string) => void;
  // 인용문 복사 — 성공 여부를 반환(카드가 "복사됨 ✓" 1.5초 피드백에 사용).
  onCopy: () => Promise<boolean>;
  onDelete: () => void;
  onJump: () => void;
  onAnswerSaved: (row: AnswerRow) => void;
  onAnswerRemoved: (id: string) => void;
  onClose: () => void;
}) {
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ text: string; meta: string; provider: string; model: string; question: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  // 메모 편집: 명시적 [저장] 버튼 어포던스. 컨트롤드 값 + 변경 여부로 버튼 활성.
  // blur 저장은 백업으로 유지하고, 저장 직후 "저장됨 ✓"을 1.5초 표시.
  const savedComment = highlight.comment ?? "";
  const [noteDraft, setNoteDraft] = useState(savedComment);
  const [noteSaved, setNoteSaved] = useState(false);
  const savedFlashRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 인용문 복사 피드백("복사됨 ✓" 1.5초).
  const [copied, setCopied] = useState(false);
  const copiedFlashRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // ✎/💬 플로우 초기 포커스용 ref.
  const noteInputRef = useRef<HTMLTextAreaElement | null>(null);
  const askInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    return () => {
      if (savedFlashRef.current) clearTimeout(savedFlashRef.current);
      if (copiedFlashRef.current) clearTimeout(copiedFlashRef.current);
    };
  }, []);
  // 오픈 모드에 따라 해당 입력에 포커스(✎ → 메모, 💬 → AI). 마운트 1회.
  useEffect(() => {
    if (initialMode === "note") noteInputRef.current?.focus();
    else if (initialMode === "ask") askInputRef.current?.focus();
    // ❓해설: 마운트 즉시 발화(입력 없음 — 원클릭). 응답은 기존 AI 답변 draft 카드 문법으로.
    else if (initialMode === "explain") void explain();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const noteDirty = noteDraft.trim() !== savedComment;
  function saveNote() {
    if (!noteDirty) return;
    onComment(noteDraft.trim());
    setNoteSaved(true);
    if (savedFlashRef.current) clearTimeout(savedFlashRef.current);
    savedFlashRef.current = setTimeout(() => setNoteSaved(false), 1500);
  }
  async function doCopy() {
    const ok = await onCopy();
    if (!ok) return;
    setCopied(true);
    if (copiedFlashRef.current) clearTimeout(copiedFlashRef.current);
    copiedFlashRef.current = setTimeout(() => setCopied(false), 1500);
  }
  const W = 340;
  // 페이지 오버레이 안 absolute % 배치(link-layer 팝오버와 동일 heuristic — 문서와 함께 스크롤).
  const placement = placeInPage(anchor, 6);

  async function ask() {
    if (!question.trim() || asking) return;
    setAsking(true);
    setError(null);
    setDraft(null);
    try {
      const res = await fetch(`/api/papers/${paperId}/ask`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question, highlightText: highlight.selectedText, page: highlight.page }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error ?? `요청 실패 (${res.status})`);
      } else {
        setDraft({
          text: json.answer,
          meta: `${json.provider}/${json.model} · ${(json.ms / 1000).toFixed(1)}s`,
          provider: json.provider,
          model: json.model,
          question,
        });
      }
    } catch {
      setError("네트워크 오류 — 서버에 연결할 수 없습니다");
    } finally {
      setAsking(false);
    }
  }

  // ❓해설(G-2d): /explain 라우트 호출 — 결과는 ask와 같은 draft 카드(스레드에 저장 =
  // 기존 highlight_answers 경로 재사용, question은 고정 라벨 "[해설]").
  async function explain() {
    if (asking) return;
    setAsking(true);
    setError(null);
    setDraft(null);
    try {
      const res = await fetch(`/api/papers/${paperId}/explain`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ selection: highlight.selectedText, context: explainCtx ?? highlight.selectedText, page: highlight.page }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error ?? `요청 실패 (${res.status})`);
      } else {
        setDraft({
          text: json.answer,
          meta: `${json.provider}/${json.model} · ${(json.ms / 1000).toFixed(1)}s`,
          provider: json.provider,
          model: json.model,
          question: "[해설]",
        });
      }
    } catch {
      setError("네트워크 오류 — 서버에 연결할 수 없습니다");
    } finally {
      setAsking(false);
    }
  }

  async function saveDraft() {
    if (!draft || saving) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/highlights/${highlight.id}/answers`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: draft.question, answer: draft.text, provider: draft.provider, model: draft.model }),
      });
      if (res.ok) {
        const row = (await res.json()) as AnswerRow;
        onAnswerSaved(row);
        setDraft(null);
        setQuestion("");
      }
    } finally {
      setSaving(false);
    }
  }

  async function removeAnswer(id: string) {
    const res = await fetch(`/api/answers/${id}`, { method: "DELETE" });
    if (res.ok || res.status === 404) onAnswerRemoved(id);
  }

  return (
    <div
      data-ah-card
      style={{
        ...placement,
        zIndex: 2147483000,
        width: W,
        maxWidth: "92%", // 좁은 페이지 폭 방어(오버레이 밖으로 크게 넘치지 않게)
        maxHeight: "70vh",
        overflowY: "auto",
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        boxShadow: "0 4px 16px rgba(0,0,0,.4)",
        padding: 12,
        boxSizing: "border-box",
        fontSize: 13,
        color: "var(--text)",
        pointerEvents: "auto", // 오버레이 슬롯은 pointer-events:none — 카드는 클릭 받아야 함
      }}
    >
      {/* 발췌 + 점프/닫기 */}
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
        <button
          onClick={onJump}
          title="본문에서 보기"
          style={{
            flex: 1,
            textAlign: "left",
            background: "transparent",
            border: "none",
            color: "var(--text)",
            cursor: "pointer",
            fontSize: 13,
            fontStyle: "italic",
            padding: 0,
            lineHeight: 1.4,
          }}
        >
          &quot;{highlight.selectedText.length > 140 ? `${highlight.selectedText.slice(0, 140)}…` : highlight.selectedText}&quot;
        </button>
        <button
          onClick={onClose}
          title="닫기"
          style={{ background: "transparent", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 16, padding: 0, lineHeight: 1 }}
        >
          ×
        </button>
      </div>
      <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>p.{highlight.page}</div>

      {/* 색 변경 스와치 */}
      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        {HIGHLIGHT_COLORS.map((c) => (
          <button
            key={c}
            title={COLOR_LABEL[c]}
            onClick={() => onColor(c)}
            style={{
              width: 22,
              height: 22,
              borderRadius: "50%",
              border: highlight.color === c ? "2px solid var(--accent-gold)" : "1px solid rgba(0,0,0,.25)",
              background: HIGHLIGHT_COLOR_CSS[c],
              cursor: "pointer",
              padding: 0,
            }}
          />
        ))}
        <span style={{ flex: 1 }} />
        {/* ❝의 새 집: 명시적 "인용문 복사" 텍스트 버튼(툴바에서 이관). 클릭 시 "복사됨 ✓" 1.5초. */}
        <button
          onClick={() => void doCopy()}
          title="출처와 함께 인용문 복사"
          style={{
            background: "transparent",
            border: "1px solid " + (copied ? "var(--accent-teal)" : "var(--border)"),
            borderRadius: 6,
            color: copied ? "var(--accent-teal)" : "var(--text)",
            cursor: "pointer",
            fontSize: 12,
            height: 22,
            padding: "0 10px",
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            whiteSpace: "nowrap",
          }}
        >
          {copied ? <span>복사됨 ✓</span> : (
            <>
              <span aria-hidden>❝</span>
              <span>인용문 복사</span>
            </>
          )}
        </button>
      </div>

      {/* 메모 편집(수정 1): 명시적 [저장] 버튼(변경 시만 활성) · Enter 저장(Shift+Enter 줄바꿈) ·
          blur 저장은 백업 유지 · 저장 직후 "저장됨 ✓" 1.5초 */}
      <div style={{ marginTop: 10 }}>
        <textarea
          ref={noteInputRef}
          value={noteDraft}
          onChange={(e) => setNoteDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              saveNote();
            }
          }}
          onBlur={saveNote}
          placeholder="메모를 입력하세요…"
          rows={2}
          style={{
            width: "100%",
            background: "rgba(0,0,0,.18)",
            border: "1px solid var(--border)",
            borderRadius: 6,
            color: "var(--text)",
            padding: "8px 10px",
            fontSize: 13,
            resize: "vertical",
            outline: "none",
            boxSizing: "border-box",
            fontFamily: "inherit",
          }}
        />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, marginTop: 6, minHeight: 22 }}>
          {noteSaved && <span style={{ fontSize: 11, color: "var(--accent-teal)" }}>저장됨 ✓</span>}
          <button
            disabled={!noteDirty}
            onClick={saveNote}
            title="메모 저장 (Enter)"
            style={{
              background: noteDirty ? "var(--accent-teal)" : "var(--border)",
              border: "none",
              borderRadius: 6,
              color: noteDirty ? "#04201f" : "var(--muted)",
              cursor: noteDirty ? "pointer" : "default",
              fontSize: 12,
              padding: "4px 12px",
              fontWeight: 600,
            }}
          >
            저장
          </button>
        </div>
      </div>

      {/* AI 질문 스레드 */}
      <div style={{ marginTop: 12, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
        <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6, letterSpacing: 0.3 }}>AI에게 질문</div>
        {answers.map((a) => (
          <div key={a.id} style={{ background: "rgba(0,0,0,.18)", borderRadius: 6, padding: "8px 10px", marginBottom: 6 }}>
            <div style={{ fontWeight: 600 }}>Q. {a.question}</div>
            <div style={{ whiteSpace: "pre-wrap", marginTop: 3 }}>{a.answer}</div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4, display: "flex", justifyContent: "space-between" }}>
              <span>
                {a.provider}/{a.model}
              </span>
              <button
                onClick={() => void removeAnswer(a.id)}
                style={{ background: "transparent", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 11, padding: 0 }}
              >
                삭제
              </button>
            </div>
          </div>
        ))}
        {draft && (
          <div style={{ background: "rgba(0,0,0,.18)", borderRadius: 6, padding: "8px 10px", marginBottom: 6 }}>
            <div style={{ whiteSpace: "pre-wrap" }}>{draft.text}</div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>{draft.meta}</span>
              <button
                disabled={saving}
                onClick={() => void saveDraft()}
                style={{ background: "var(--accent-gold)", border: "none", borderRadius: 5, color: "#1a1200", cursor: "pointer", fontSize: 11, padding: "3px 8px", fontWeight: 600 }}
              >
                {saving ? "저장 중…" : "스레드에 저장"}
              </button>
            </div>
          </div>
        )}
        {error && <div style={{ color: "#e05d5d", fontSize: 12, marginBottom: 6 }}>{error}</div>}
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input
            ref={askInputRef}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && question.trim()) void ask();
            }}
            placeholder="이 부분이 왜 중요한가요?"
            style={{
              flex: 1,
              background: "rgba(0,0,0,.18)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              color: "var(--text)",
              padding: "8px 10px",
              fontSize: 13,
              outline: "none",
            }}
          />
          <button
            disabled={asking || !question.trim()}
            onClick={() => void ask()}
            style={{
              background: asking || !question.trim() ? "var(--border)" : "var(--accent-teal)",
              border: "none",
              borderRadius: 6,
              color: asking || !question.trim() ? "var(--muted)" : "#04201f",
              cursor: asking || !question.trim() ? "default" : "pointer",
              fontSize: 13,
              padding: "8px 12px",
              fontWeight: 600,
              whiteSpace: "nowrap",
            }}
          >
            {asking ? "생각 중…" : "질문"}
          </button>
        </div>
      </div>

      {/* 2단계 삭제(휴지통 → "삭제?") */}
      <div style={{ marginTop: 12, display: "flex", justifyContent: "flex-end" }}>
        <button
          onClick={() => {
            if (confirmDel) onDelete();
            else setConfirmDel(true);
          }}
          onBlur={() => setConfirmDel(false)}
          style={{
            background: "transparent",
            border: "1px solid " + (confirmDel ? "#e05d5d" : "var(--border)"),
            borderRadius: 6,
            color: confirmDel ? "#e05d5d" : "var(--muted)",
            cursor: "pointer",
            fontSize: 12,
            padding: "5px 10px",
          }}
        >
          {confirmDel ? "삭제?" : "🗑 삭제"}
        </button>
      </div>
    </div>
  );
}
