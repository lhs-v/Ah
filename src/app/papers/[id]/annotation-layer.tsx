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

import { useCallback, useEffect, useRef, useState } from "react";
import type { TextMap } from "@/viewer/textmap";
import { selectionToRects, hitTest, type HighlightRects } from "@/viewer/annotations";
import { HIGHLIGHT_COLORS, type HighlightColor } from "@/highlights/service";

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
const COLOR_CSS: Record<HighlightColor, string> = {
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
    a.position.rects.forEach((r) => {
      const div = document.createElement("div");
      div.className = "ah-hl";
      div.dataset.id = a.id;
      div.style.position = "absolute";
      div.style.left = `${r.x * 100}%`;
      div.style.top = `${r.y * 100}%`;
      div.style.width = `${r.w * 100}%`;
      div.style.height = `${r.h * 100}%`;
      div.style.background = COLOR_CSS[a.color] ?? COLOR_CSS.yellow;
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

// 선택 미니 툴바 상태.
type ToolbarState = { sel: SelInfo; tm: TextMap; anchor: { left: number; bottom: number; top: number } };
// 카드 팝오버 상태 — 클릭한 하이라이트 + 화면 앵커.
type CardState = { id: string; anchor: { left: number; bottom: number; top: number } };

export default function AnnotationLayer({
  paperId,
  initialHighlights,
  initialAnswers,
  reader,
  registerPageRendered,
}: {
  paperId: string;
  initialHighlights: HighlightRow[];
  initialAnswers: AnswerRow[];
  reader: ReaderLike;
  registerPageRendered: (cb: (pageNum: number, info: PageRenderInfo) => void) => () => void;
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
        // 카드 앵커: 첫 rect의 화면 위치(페이지 rect + % → px).
        const r0 = hit.position.rects[0];
        const left = pr.left + (r0?.x ?? 0) * pr.width;
        const top = pr.top + (r0?.y ?? 0) * pr.height;
        const bottom = top + (r0?.h ?? 0) * pr.height;
        setCard({ id, anchor: { left, bottom, top } });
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
  const createHighlight = useCallback(
    // initialComment: ✎ 인라인 메모 플로우가 하이라이트 생성과 동시에 코멘트를 심는다(수정 1).
    // 값이 있으면 openNote를 강제하지 않는다(메모를 이미 확정했으므로 카드를 열 필요 없음).
    async (color: HighlightColor, openNote: boolean, initialComment?: string) => {
      if (!toolbar) return;
      const { sel, tm } = toolbar;
      // rect(scale=1)와 같은 좌표계의 분모 — 참조 구현 동형(리뷰 Critical).
      // getTextMap의 rect는 scale=1 px 기준이므로 분모도 scale=1 페이지 크기를 써야 한다.
      const size = await readerRef.current.pageSizeAt1(sel.page);
      const pw = size.width || 1;
      const ph = size.height || 1;
      const rects = selectionToRects(tm, sel.start, sel.end, pw, ph);
      if (!rects.length) return;
      const position: HighlightRects = { page: sel.page, rects, anchorText: sel.text.slice(0, 300) };
      const comment = initialComment?.trim() ? initialComment.trim() : null;
      const optimisticId = `tmp-${Date.now()}`;
      const optimistic: HighlightRow = {
        id: optimisticId,
        page: sel.page,
        position,
        selectedText: sel.text.slice(0, 1000),
        color,
        comment,
      };
      setItems((prev) => [...prev, optimistic]);
      window.getSelection()?.removeAllRanges();
      setToolbar(null);
      const res = await fetch(`/api/papers/${paperId}/highlights`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          page: sel.page,
          position,
          selectedText: sel.text.slice(0, 1000),
          color,
          ...(comment ? { comment } : {}),
        }),
      });
      if (res.ok) {
        const row = (await res.json()) as HighlightRow;
        setItems((prev) => prev.map((h) => (h.id === optimisticId ? row : h)));
        if (openNote) {
          const r0 = position.rects[0];
          const overlayNow = readerRef.current.getOverlay(sel.page);
          const pr = overlayNow?.getBoundingClientRect();
          if (pr) {
            const left = pr.left + (r0?.x ?? 0) * pr.width;
            const top = pr.top + (r0?.y ?? 0) * pr.height;
            setCard({ id: row.id, anchor: { left, bottom: top + (r0?.h ?? 0) * pr.height, top } });
          }
        }
      } else {
        // 실패 롤백.
        setItems((prev) => prev.filter((h) => h.id !== optimisticId));
      }
    },
    [toolbar, paperId],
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

  const copyQuote = useCallback(
    (text: string, page: number) => {
      const title = readerRef.current.paperTitle || "문서";
      const quote = `"${text.trim()}" — ${title}, p.${page}`;
      void navigator.clipboard?.writeText(quote).catch(() => {});
    },
    [],
  );

  const selected = card ? items.find((h) => h.id === card.id) ?? null : null;

  return (
    <>
      {toolbar && (
        <SelectionToolbar
          anchor={toolbar.anchor}
          onColor={(c) => void createHighlight(c, false)}
          onNote={(note) => void createHighlight("yellow", false, note)}
          onCopy={() => {
            copyQuote(toolbar.sel.text, toolbar.sel.page);
            window.getSelection()?.removeAllRanges();
            setToolbar(null);
          }}
          onAsk={() => void createHighlight("yellow", true)}
        />
      )}
      {selected && card && (
        <HighlightCard
          key={selected.id}
          paperId={paperId}
          highlight={selected}
          anchor={card.anchor}
          answers={answers.filter((a) => a.highlightId === selected.id)}
          onColor={(c) => void changeColor(selected.id, c)}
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
      )}
    </>
  );
}

// ── 선택 미니 툴바 ───────────────────────────────────────────────────────────
// 4색 스와치(24px 원) · 메모✎ · ❝복사 · AI💬. var(--surface)·라운드8·그림자·간격8.
// pointerdown preventDefault로 버튼 누르는 순간 선택 해제를 막는다(참조 구현 동형).
//
// 수정 1(사용자 피드백): ✎ 클릭 시 모드 전환 — 다른 아이콘(스와치·❝·💬)을 숨기고 입력줄+[저장]+[취소]
// 만 보여 "메모 모드"임을 분명히 한다. 저장하면 하이라이트+메모를 동시에 생성(onNote(note)).
// ❝ 버튼은 툴팁만으론 인용 복사임을 오인하므로 "복사" 텍스트 라벨을 병기(이번 실증).
function SelectionToolbar({
  anchor,
  onColor,
  onNote,
  onCopy,
  onAsk,
}: {
  anchor: { left: number; bottom: number; top: number };
  onColor: (c: HighlightColor) => void;
  onNote: (note: string) => void;
  onCopy: () => void;
  onAsk: () => void;
}) {
  const [noteMode, setNoteMode] = useState(false);
  const [note, setNote] = useState("");
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  // 메모 모드 진입 시 입력에 포커스.
  useEffect(() => {
    if (noteMode) inputRef.current?.focus();
  }, [noteMode]);
  // 모드에 따라 폭이 달라져 배치 기준도 달라진다(입력 모드는 넓게).
  const pos = placeBelow(anchor, noteMode ? 300 : 232, 44);

  if (noteMode) {
    return (
      <div
        data-ah-toolbar
        onPointerDown={(e) => e.preventDefault()}
        style={{
          position: "fixed",
          left: pos.left,
          top: pos.top,
          zIndex: 2147483000,
          display: "flex",
          alignItems: "flex-end",
          gap: 6,
          padding: "8px 10px",
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 8,
          boxShadow: "0 4px 16px rgba(0,0,0,.4)",
        }}
      >
        <textarea
          ref={inputRef}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            // Enter 저장 · Shift+Enter 줄바꿈 · Esc 취소.
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              onNote(note);
            } else if (e.key === "Escape") {
              e.preventDefault();
              setNoteMode(false);
              setNote("");
            }
          }}
          placeholder="메모를 입력하세요…"
          rows={1}
          style={{
            width: 200,
            background: "rgba(0,0,0,.18)",
            border: "1px solid var(--border)",
            borderRadius: 6,
            color: "var(--text)",
            padding: "6px 8px",
            fontSize: 13,
            resize: "none",
            outline: "none",
            fontFamily: "inherit",
            lineHeight: 1.4,
          }}
        />
        <button
          title="하이라이트 + 메모 저장 (Enter)"
          onClick={() => onNote(note)}
          style={{
            background: "var(--accent-teal)",
            border: "none",
            borderRadius: 6,
            color: "#04201f",
            cursor: "pointer",
            fontSize: 13,
            padding: "7px 12px",
            fontWeight: 600,
            whiteSpace: "nowrap",
          }}
        >
          저장
        </button>
        <button
          title="취소 (Esc)"
          onClick={() => {
            setNoteMode(false);
            setNote("");
          }}
          style={{
            background: "transparent",
            border: "1px solid var(--border)",
            borderRadius: 6,
            color: "var(--muted)",
            cursor: "pointer",
            fontSize: 13,
            padding: "7px 10px",
            whiteSpace: "nowrap",
          }}
        >
          취소
        </button>
      </div>
    );
  }

  return (
    <div
      data-ah-toolbar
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
          onClick={() => onColor(c)}
          style={{
            width: 24,
            height: 24,
            borderRadius: "50%",
            border: "1px solid rgba(0,0,0,.25)",
            background: COLOR_CSS[c],
            cursor: "pointer",
            padding: 0,
          }}
        />
      ))}
      <span style={{ width: 1, height: 22, background: "var(--border)" }} />
      <IconButton title="하이라이트 + 메모" onClick={() => setNoteMode(true)} label="✎" />
      {/* ❝ 는 툴팁만으론 오인 — "복사" 텍스트 라벨 병기(수정 1) */}
      <button
        title="출처와 함께 인용 복사"
        onClick={onCopy}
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
          padding: "0 8px",
        }}
      >
        <span aria-hidden>❝</span>
        <span>복사</span>
      </button>
      <IconButton title="AI에게 질문" onClick={onAsk} label="💬" />
    </div>
  );
}

function IconButton({ title, onClick, label }: { title: string; onClick: () => void; label: string }) {
  return (
    <button
      title={title}
      onClick={onClick}
      style={{
        width: 28,
        height: 28,
        borderRadius: 6,
        border: "1px solid var(--border)",
        background: "transparent",
        color: "var(--text)",
        cursor: "pointer",
        fontSize: 14,
        lineHeight: 1,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {label}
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
  anchor: { left: number; bottom: number; top: number };
  answers: AnswerRow[];
  onColor: (c: HighlightColor) => void;
  onComment: (v: string) => void;
  onCopy: () => void;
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
  // 메모 편집(수정 1): 명시적 [저장] 버튼 어포던스. 컨트롤드 값 + 변경 여부로 버튼 활성.
  // blur 저장은 백업으로 유지하고, 저장 직후 "저장됨 ✓"을 1.5초 표시.
  const savedComment = highlight.comment ?? "";
  const [noteDraft, setNoteDraft] = useState(savedComment);
  const [noteSaved, setNoteSaved] = useState(false);
  const savedFlashRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (savedFlashRef.current) clearTimeout(savedFlashRef.current);
    };
  }, []);
  const noteDirty = noteDraft.trim() !== savedComment;
  function saveNote() {
    if (!noteDirty) return;
    onComment(noteDraft.trim());
    setNoteSaved(true);
    if (savedFlashRef.current) clearTimeout(savedFlashRef.current);
    savedFlashRef.current = setTimeout(() => setNoteSaved(false), 1500);
  }
  const W = 340;
  const pos = placeBelow(anchor, W, 220);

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
        position: "fixed",
        left: pos.left,
        top: pos.top,
        zIndex: 2147483000,
        width: W,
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
              background: COLOR_CSS[c],
              cursor: "pointer",
              padding: 0,
            }}
          />
        ))}
        <span style={{ flex: 1 }} />
        {/* ❝ 는 저장 버튼처럼 오인됨 — "복사" 텍스트 라벨 병기(수정 1) */}
        <button
          onClick={onCopy}
          title="출처와 함께 인용 복사"
          style={{
            background: "transparent",
            border: "1px solid var(--border)",
            borderRadius: 6,
            color: "var(--text)",
            cursor: "pointer",
            fontSize: 12,
            height: 22,
            padding: "0 8px",
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
          }}
        >
          <span aria-hidden>❝</span>
          <span>복사</span>
        </button>
      </div>

      {/* 메모 편집(수정 1): 명시적 [저장] 버튼(변경 시만 활성) · Enter 저장(Shift+Enter 줄바꿈) ·
          blur 저장은 백업 유지 · 저장 직후 "저장됨 ✓" 1.5초 */}
      <div style={{ marginTop: 10 }}>
        <textarea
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
