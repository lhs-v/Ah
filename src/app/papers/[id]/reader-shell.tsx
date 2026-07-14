"use client";

// 리더 2.0 통합 셸 (§3.6 Task 4) — viewer-shell.tsx(rph 기반)의 대체.
// pdfjs 직접 구동 리더(reader.tsx) 위에 오버레이 두 층(link-layer·annotation-layer)을 장착하고,
// 접이식 원문(collapsible-viewer)·하이라이트 탭(paper-tabs) 사이의 "펼침 + 스크롤" 좌표를 잇는다.
//
// ── 이 파일이 담당하는 것 ────────────────────────────────────────────────────
//  1) 리더 마운트: <Reader onReady onPageRendered> — pdfUrl은 기존 /api/papers/[id]/pdf 그대로.
//  2) onPageRendered fan-out: reader는 단일 콜백만 받으므로, 여기서 구독자 집합에 브로드캐스트해
//     link-layer·annotation-layer 둘 다에 전달한다(registerPageRendered로 각자 구독).
//  3) 오버레이 장착: api 준비 후 <LinkLayer>(인용 팝오버·미리보기)와 <AnnotationLayer>(4색
//     하이라이트·카드·AI 스레드)를 붙인다. annotation-layer의 ReaderLike는 api에서 만든다.
//  4) references 로드: 팝오버 매칭용 참고문헌을 클라에서 1회 fetch(page.tsx 수정 없이 —
//     viewer-shell이 하던 방식 유지). 정렬 배열이라 [n] 인덱스 불신 → 지문 매칭이 1차(§3.4).
//  5) 접힘 소유 + 점프 브리지: 접이식 원문의 접힘 상태를 여기서 소유하고(localStorage 지속),
//     하이라이트 탭이 항목 클릭 시 호출할 jumpTo(page, y)를 컨텍스트로 노출한다(펼침 → scrollToPage).
//
// AI 질문 로직은 Task 3에서 annotation-layer 카드로 이관 완료 → 이 셸엔 질문 UI가 없다.

import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ReferenceRow } from "@/citations/references-view";
import Reader, { type ReaderApi, type PageRenderInfo } from "./reader";
import { LinkLayer } from "./link-layer";
import AnnotationLayer, {
  type ReaderLike,
  type HighlightRow,
  type AnswerRow,
} from "./annotation-layer";
import CollapsibleViewer, { VIEWER_COLLAPSED_KEY } from "./collapsible-viewer";
import ReaderRails from "./reader-rails";
import { saveProgress } from "@/viewer/reading-store";
import { exportMarkdown } from "@/viewer/export-md";

// PDF 다크 필터 산식(참조 comfort.js .theme-dark 캔버스 필터) — 흰 배경 반전 + 색상 회전으로
// 원색을 복원. filter는 페이지 <canvas>에만 건다(오버레이 div엔 상속 안 됨).
// ── 하이라이트 blend 상호작용(육안 검증 항목) ──
// 하이라이트/검색 rects는 캔버스 위 별도 오버레이 div(mix-blend-mode:multiply)다. CSS filter는
// 합성 전 캔버스 렌더에 적용되므로, 오버레이의 multiply는 "반전된(어두운) 캔버스"를 상대로 블렌드된다.
// 밝은 형광펜 × 어두운 배경 = 탁하게 어두워질 수 있다(참조 comfort.js도 동일 한계 — 캔버스만 반전).
// 즉 순서는 "캔버스 invert → 그 위에 multiply". 다크에서 형광펜 가독성은 E2E 육안 확인 대상.
const DARK_FILTER = "invert(0.92) hue-rotate(180deg)";
const DARK_KEY = "reader:pdf-dark";
const RULER_BAND = 150; // 포커스 룰러: 밝게 유지할 세로 폭(px, 참조 comfort.js BAND).
const SAVE_DEBOUNCE_MS = 1000; // 이어읽기 저장 디바운스(§3.6 Task 6).

// ── 점프 브리지 ──────────────────────────────────────────────────────────────
// 하이라이트 탭(paper-tabs 내부)과 리더 셸은 page.tsx에서 형제 트리다. "펼침 + 스크롤"은 셸이
// 소유하므로, 공용 조상 프로바이더가 셸이 채우는 가변 핸들을 탭에 노출한다(ref 유사 · 리렌더 무관).
type JumpBridge = { jumpTo: ((page: number, yRatio: number) => void) | null };
const ReaderBridgeContext = createContext<JumpBridge | null>(null);

/** page.tsx가 접이식 원문 + 정보 탭 영역을 감싸는 프로바이더. 셸이 jumpTo를 채우고 탭이 소비. */
export function ReaderBridgeProvider({ children }: { children: ReactNode }) {
  // 안정 참조 1개 — 셸이 .jumpTo를 세팅, 탭이 호출. 값 변경이 리렌더를 유발하지 않도록 ref 유사.
  const bridge = useRef<JumpBridge>({ jumpTo: null });
  return <ReaderBridgeContext.Provider value={bridge.current}>{children}</ReaderBridgeContext.Provider>;
}

// ── 분할 레이아웃(사용자 피드백) ─────────────────────────────────────────────
// 좌 50% 원문(리더 셸) · 우 50% 기능 공간(정보 탭 — D-2c 위키 합류 예정 자리). 히어로는 위에서
// 스크롤아웃되고, 이 분할은 sticky top:0·height 100vh로 화면을 꽉 채운다(둘 다 내부 스크롤).
// 접힘: 좌 패널이 얇은 스트립으로 접히고 우(탭)가 전폭을 차지한다(상태 키 paper:viewer:collapsed 유지).
// 접힘을 여기서 소유하는 이유: 분할 컬럼 폭과 셸의 접힘 표현이 한 상태여야 어긋나지 않는다.
// 좁은 폭(<900px): 분할 대신 세로 스택(원문 위·탭 아래) — 아래 <style> 미디어쿼리가 flex-direction 전환.
//
// page.tsx는 서버 컴포넌트라 접힘(클라 state)을 알 수 없다. 그래서 우측 탭을 tabs prop(ReactNode)으로
// 받아 이 클라 래퍼가 두 컬럼을 함께 배치한다 — 접힘 한 소유자를 유지하면서 서버 조립 탭을 품는다.
const SPLIT_CLASS = "reader-split";

// 슬림 상단 바 높이(수정 3). 분할의 sticky 높이 계산이 이 값을 뺀다.
const SLIM_BAR_H = 40;

export default function ReaderSplit({
  tabs,
  ...shellProps
}: {
  tabs: ReactNode;
  paperId: string;
  paperTitle: string | null;
  initialHighlights: HighlightRow[];
  initialAnswers: AnswerRow[];
}) {
  const { paperId, paperTitle } = shellProps;
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem(VIEWER_COLLAPSED_KEY) === "1";
  });
  const setCollapsedPersist = useCallback((next: boolean) => {
    setCollapsed(next);
    try {
      window.localStorage.setItem(VIEWER_COLLAPSED_KEY, next ? "1" : "0");
    } catch {
      // 프라이빗 모드 등 — 세션 내에서만 유지
    }
  }, []);

  return (
    <>
      {/* ── 슬림 상단 바(수정 3): ← 서재 · 현재 문서 제목(항상 보이는 앵커) · 지도에서 점화 → ──
          기존 히어로 우상단의 링크 2개를 여기로 재배치했다. 스티키라 스크롤해도 앵커가 남는다. */}
      <div
        className="reader-slim-bar"
        style={{
          position: "sticky",
          top: 0,
          zIndex: 20,
          height: SLIM_BAR_H,
          display: "flex",
          alignItems: "center",
          gap: 12,
          padding: "0 12px",
          background: "var(--surface)",
          borderBottom: "1px solid var(--border)",
        }}
      >
        <a href="/" style={{ fontSize: 13, color: "var(--link)", textDecoration: "none", flex: "0 0 auto", whiteSpace: "nowrap" }}>
          ← 서재
        </a>
        <span
          title={paperTitle ?? undefined}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: 14,
            color: "var(--text)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {paperTitle ?? "(제목 인식 중)"}
        </span>
        <a
          href={`/graph?focus=${paperId}`}
          style={{
            flex: "0 0 auto",
            fontSize: 12,
            color: "var(--link)",
            border: "1px solid var(--link)",
            borderRadius: 999,
            padding: "3px 10px",
            textDecoration: "none",
            whiteSpace: "nowrap",
          }}
        >
          지도에서 점화 →
        </a>
      </div>

      <div
        className={SPLIT_CLASS}
        style={{
          // 슬림 바(40px) 아래에서 화면을 채운다. sticky top은 바 높이만큼 내려 붙는다.
          position: "sticky",
          top: SLIM_BAR_H,
          height: `calc(100vh - ${SLIM_BAR_H}px)`,
          display: "flex",
          flexDirection: "row",
          minHeight: 0,
          overflow: "hidden",
        }}
      >
        {/* 좁은 폭 폴백: <900px에서 세로 스택. sticky/100vh를 풀고 두 컬럼이 자연 높이로 쌓여 페이지가 스크롤.
            접힘 시 좌 스트립만 남기는 규칙은 인라인 flex(collapsed)로 처리하므로 미디어쿼리는 방향만 담당. */}
        <style>{`
          @media (max-width: 900px) {
            .${SPLIT_CLASS} {
              position: static !important;
              height: auto !important;
              flex-direction: column !important;
              overflow: visible !important;
            }
            .${SPLIT_CLASS} > .reader-split-left,
            .${SPLIT_CLASS} > .reader-split-right {
              flex: 0 0 auto !important;
              width: 100% !important;
              min-height: 70vh;
              border-right: none !important;
            }
          }
        `}</style>

        {/* 좌: 원문(리더 셸). 접힘 시 얇은 스트립(width auto)만 남고, 펼침 시 50% 차지. */}
        <div
          className="reader-split-left"
          style={{
            flex: collapsed ? "0 0 auto" : "1 1 50%",
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            borderRight: "1px solid var(--border)",
            overflow: "hidden",
          }}
        >
          <ReaderShell {...shellProps} collapsed={collapsed} setCollapsed={setCollapsedPersist} />
        </div>

        {/* 우: 기능 공간(정보 탭 — 개요/참고문헌/하이라이트. D-2c 위키가 합류 예정). 자체 세로 스크롤. */}
        <div
          className="reader-split-right"
          style={{
            flex: collapsed ? "1 1 auto" : "1 1 50%",
            minWidth: 0,
            minHeight: 0,
            overflow: "auto",
          }}
        >
          {tabs}
        </div>
      </div>
    </>
  );
}

// ── 리더 셸 본체 ─────────────────────────────────────────────────────────────
function ReaderShell({
  paperId,
  paperTitle,
  initialHighlights,
  initialAnswers,
  collapsed,
  setCollapsed,
}: {
  paperId: string;
  paperTitle: string | null;
  initialHighlights: HighlightRow[];
  initialAnswers: AnswerRow[];
  // 접힘은 상위 ReaderSplit이 소유(분할 컬럼 폭을 함께 제어해야 하므로). 셸은 controlled 소비자.
  collapsed: boolean;
  setCollapsed: (next: boolean) => void;
}) {
  const [api, setApi] = useState<ReaderApi | null>(null);
  const [references, setReferences] = useState<ReferenceRow[]>([]);
  const bridge = useContext(ReaderBridgeContext);

  // ── 진행바·이어읽기·스크롤스파이 상태(§3.6 Task 6) ────────────────────────
  const [progress, setProgress] = useState(0); // 스크롤 비율 0~1(상단 3px 진행바)
  const [currentPage, setCurrentPage] = useState(1); // 스크롤스파이·미니맵 현재 페이지
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 리더 스크롤 진행 콜백: 진행바·스크롤스파이 즉시 갱신 + 1s 디바운스로 이어읽기 저장.
  const onScrollProgress = useCallback(
    (ratio: number, page: number) => {
      setProgress(ratio);
      setCurrentPage(page);
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        saveProgress(paperId, { ratio, page }); // localStorage — 홈 "이어 읽기"(Task 1)가 읽는다
      }, SAVE_DEBOUNCE_MS);
    },
    [paperId],
  );
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  // ── PDF 다크 필터(캔버스 반전) · 포커스 룰러 토글 ──────────────────────────
  const [dark, setDark] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem(DARK_KEY) === "1";
  });
  const toggleDark = useCallback(() => {
    setDark((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(DARK_KEY, next ? "1" : "0");
      } catch {
        // 프라이빗 모드 — 세션 내 유지
      }
      return next;
    });
  }, []);
  const [ruler, setRuler] = useState(false);
  const toggleRuler = useCallback(() => setRuler((v) => !v), []);

  // ── 도움말 오버레이(? 단축키) ─────────────────────────────────────────────
  const [help, setHelp] = useState(false);

  // ── md 내보내기 ────────────────────────────────────────────────────────────
  // 카드/도색·라이브 편집은 annotation-layer가 소유하고 서버에 영속한다(annotation-layer는 이
  // 태스크 수정 대상 밖). 내보내기 시점에 GET /highlights로 최신 하이라이트(색·메모·발췌·페이지)를
  // 다시 받아 서버 진실을 반영한다. AI 답변은 페이지 초기 스냅샷을 쓴다(문서 레벨 GET이 없고,
  // 답변은 세션 중 드물게 변한다 — 신규 답변 반영은 새로고침 후 내보내기로 커버).
  const answersRef = useRef<AnswerRow[]>(initialAnswers);
  answersRef.current = initialAnswers;
  const doExport = useCallback(async () => {
    let highlights: HighlightRow[] = initialHighlights;
    try {
      const res = await fetch(`/api/papers/${paperId}/highlights`);
      if (res.ok) {
        const rows = (await res.json()) as Array<{
          id: string;
          page: number;
          color: string | null;
          selectedText: string;
          comment: string | null;
        }>;
        highlights = rows.map((r) => ({
          id: r.id,
          page: r.page,
          position: { page: r.page, rects: [], anchorText: "" },
          color: (r.color ?? "yellow") as HighlightRow["color"],
          selectedText: r.selectedText,
          comment: r.comment,
        }));
      }
    } catch {
      // 네트워크 실패 시 초기 스냅샷으로 폴백(내보내기는 부가 기능 — 실패해도 최선의 데이터로 진행).
    }
    const md = exportMarkdown({
      title: paperTitle ?? "문서",
      highlights: highlights.map((h) => ({
        id: h.id,
        page: h.page,
        color: h.color,
        selectedText: h.selectedText,
        comment: h.comment,
      })),
      answers: answersRef.current.map((a) => ({
        id: a.id,
        highlightId: a.highlightId,
        question: a.question,
        answer: a.answer,
        provider: a.provider,
        model: a.model,
      })),
    });
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(paperTitle ?? "notes").replace(/[\\/:*?"<>|]/g, "_").slice(0, 60)}-notes.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, [paperId, paperTitle, initialHighlights]);

  // onPageRendered fan-out: 구독자 집합에 브로드캐스트(link-layer·annotation-layer 각자 구독).
  const subscribersRef = useRef<Set<(n: number, info: PageRenderInfo) => void>>(new Set());
  const registerPageRendered = useCallback(
    (cb: (n: number, info: PageRenderInfo) => void) => {
      subscribersRef.current.add(cb);
      return () => {
        subscribersRef.current.delete(cb);
      };
    },
    [],
  );
  const onPageRendered = useCallback((n: number, info: PageRenderInfo) => {
    for (const cb of subscribersRef.current) cb(n, info);
  }, []);

  const onReady = useCallback((a: ReaderApi) => setApi(a), []);

  // 참고문헌 매칭 데이터(§3.4) — 클라 1회 fetch. GET /api/papers/[id]/references는
  // paperReferencesView 결과(상태·인용수 정렬)를 준다. 정렬 배열이라 [n] 인덱스 대응은 불신.
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/papers/${paperId}/references`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => {
        if (!cancelled && Array.isArray(d)) setReferences(d as ReferenceRow[]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [paperId]);

  // annotation-layer가 받는 최소 리더 계약. api가 준비돼야 만들어진다(그전엔 레이어 미장착).
  const readerLike = useMemo<ReaderLike | null>(() => {
    if (!api) return null;
    return {
      getOverlay: (n) => api.getOverlay(n),
      getTextMap: (n) => api.getTextMap(n),
      scrollToPage: (n, y) => api.scrollToPage(n, y),
      pageSizeAt1: (n) => api.pageSizeAt1(n),
      paperTitle: paperTitle ?? undefined,
    };
  }, [api, paperTitle]);

  // 점프 브리지 등록: 하이라이트 탭 클릭 → 펼침 + 해당 페이지/y로 스크롤. api 준비 후에만 유효.
  useEffect(() => {
    if (!bridge) return;
    bridge.jumpTo = (page: number, yRatio: number) => {
      setCollapsed(false); // 접혀 있으면 펼친다(좌 패널 복원)
      // 펼침(display 전환) 직후 레이아웃이 잡히도록 다음 프레임에 스크롤.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => api?.scrollToPage(page, yRatio));
      });
    };
    return () => {
      if (bridge) bridge.jumpTo = null;
    };
  }, [bridge, api, setCollapsed]);

  // ── 단축키(참조 shortcuts.js 1차분: J/K·←/→·T·F·D·?) ──────────────────────
  // 안정 콜백 유지를 위해 최신 api·핸들러를 ref로 본다(리스너는 1회 등록). 입력/텍스트에어리어
  // /contenteditable 포커스 중엔 무시(참조 동형). ?·도움말 열림 중 Esc는 도움말만 닫는다.
  const shortcutRef = useRef({ api, toggleDark, toggleRuler, doExport, setHelp });
  shortcutRef.current = { api, toggleDark, toggleRuler, doExport, setHelp };
  const [railToggleTab, setRailToggleTab] = useState<{ tab: "toc" | "search"; n: number } | null>(null);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && t.closest("input, textarea, select, [contenteditable]")) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const s = shortcutRef.current;
      if (e.key === "?") {
        e.preventDefault();
        s.setHelp((v) => !v);
        return;
      }
      if (e.key === "Escape") {
        s.setHelp(false);
        return;
      }
      const a = s.api;
      switch (e.key) {
        case "j":
        case "J":
          if (a) a.scrollByViewport(1);
          break;
        case "k":
        case "K":
          if (a) a.scrollByViewport(-1);
          break;
        case "ArrowRight":
          if (a) a.scrollToPage(Math.min(a.numPages, a.currentPage() + 1), 0);
          break;
        case "ArrowLeft":
          if (a) a.scrollToPage(Math.max(1, a.currentPage() - 1), 0);
          break;
        case "t":
        case "T":
          setRailToggleTab({ tab: "toc", n: Date.now() });
          break;
        case "f":
        case "F":
          setRailToggleTab({ tab: "search", n: Date.now() });
          break;
        case "d":
        case "D":
          s.toggleDark();
          break;
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ── 포커스 룰러: 마우스 y 주변 ±150px 밖을 어둡게(참조 comfort.js position 동형) ──
  const [rulerY, setRulerY] = useState<number>(() => (typeof window !== "undefined" ? window.innerHeight / 2 : 300));
  useEffect(() => {
    if (!ruler) return;
    let raf = 0;
    function onMove(e: MouseEvent) {
      cancelAnimationFrame(raf);
      const y = e.clientY;
      raf = requestAnimationFrame(() => setRulerY(y));
    }
    window.addEventListener("mousemove", onMove, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("mousemove", onMove);
    };
  }, [ruler]);

  return (
    <CollapsibleViewer collapsed={collapsed} onToggle={() => setCollapsed(!collapsed)}>
      {/* 좌 레일(목차·검색·미니맵) — api 준비 후 장착. collapsible 본문(85vh flex)의 첫 flex 자식. */}
      {api && (
        <ReaderRails
          api={api}
          currentPage={currentPage}
          registerPageRendered={registerPageRendered}
          activate={railToggleTab ? { tab: railToggleTab.tab, nonce: railToggleTab.n } : null}
        />
      )}

      {/* 리더 스크롤러는 position:absolute inset:0 → 부모가 position:relative·정의된 높이 필요.
          collapsible 본문(85vh flex)의 자식으로서 flex:1·relative로 채운다. */}
      <div
        className={dark ? "reader-dark" : undefined}
        style={{ position: "relative", flex: 1, minWidth: 0 }}
      >
        {/* PDF 다크 필터: 캔버스만 반전(오버레이 div는 대상 밖 — 형광펜/링크/검색 rects 보존).
            .reader-scroller 내부의 유일한 <canvas>는 페이지 캔버스이므로 이 셀렉터가 그것만 노린다. */}
        {dark && (
          <style>{`.reader-dark .reader-scroller canvas { filter: ${DARK_FILTER}; }`}</style>
        )}

        {/* 상단 3px 진행바(스크롤 비율) */}
        <div
          aria-hidden
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            height: 3,
            width: `${(progress * 100).toFixed(2)}%`,
            background: "var(--accent-teal)",
            zIndex: 6,
            transition: "width 120ms linear",
            pointerEvents: "none",
          }}
        />

        {/* 편의 툴바(우상단): 다크 필터·포커스 룰러·md 내보내기·도움말 */}
        <div
          style={{
            position: "absolute",
            top: 8,
            right: 12,
            zIndex: 6,
            display: "flex",
            gap: 6,
          }}
        >
          <ToolButton title="PDF 다크 필터 (D)" active={dark} onClick={toggleDark} label="🌙" />
          <ToolButton title="포커스 룰러" active={ruler} onClick={toggleRuler} label="▤" />
          <ToolButton title="하이라이트·메모·AI 답변 Markdown 내보내기" onClick={() => void doExport()} label="⬇" />
          <ToolButton title="키보드 단축키 (?)" onClick={() => setHelp((v) => !v)} label="?" />
        </div>

        <Reader
          pdfUrl={`/api/papers/${paperId}/pdf`}
          onReady={onReady}
          onPageRendered={onPageRendered}
          onScrollProgress={onScrollProgress}
        />
        {api && (
          <LinkLayer api={api} references={references} registerPageRendered={registerPageRendered} />
        )}
        {api && readerLike && (
          <AnnotationLayer
            paperId={paperId}
            initialHighlights={initialHighlights}
            initialAnswers={initialAnswers}
            reader={readerLike}
            registerPageRendered={registerPageRendered}
          />
        )}

        {/* 포커스 룰러 셰이드(마우스 y ±150px 밖 어둡게) — 이벤트 투과. */}
        {ruler && (
          <>
            <div
              aria-hidden
              style={{
                position: "fixed",
                left: 0,
                right: 0,
                top: 0,
                height: Math.max(0, rulerY - RULER_BAND / 2),
                background: "rgba(0,0,0,0.55)",
                zIndex: 2147483000,
                pointerEvents: "none",
              }}
            />
            <div
              aria-hidden
              style={{
                position: "fixed",
                left: 0,
                right: 0,
                top: rulerY + RULER_BAND / 2,
                bottom: 0,
                background: "rgba(0,0,0,0.55)",
                zIndex: 2147483000,
                pointerEvents: "none",
              }}
            />
          </>
        )}

        {/* 도움말 오버레이(? 단축키) */}
        {help && <HelpOverlay onClose={() => setHelp(false)} />}
      </div>
    </CollapsibleViewer>
  );
}

// ── 편의 툴바 버튼 ───────────────────────────────────────────────────────────
function ToolButton({
  title,
  label,
  onClick,
  active,
}: {
  title: string;
  label: string;
  onClick: () => void;
  active?: boolean;
}) {
  return (
    <button
      title={title}
      onClick={onClick}
      style={{
        width: 30,
        height: 30,
        borderRadius: 6,
        border: "1px solid var(--border)",
        background: active ? "var(--accent-teal)" : "var(--surface)",
        color: active ? "#04201f" : "var(--text)",
        cursor: "pointer",
        fontSize: 14,
        lineHeight: 1,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        boxShadow: "0 1px 4px rgba(0,0,0,.35)",
      }}
    >
      {label}
    </button>
  );
}

// ── 도움말 오버레이(? 단축키) — 참조 shortcuts.js toggleHelp의 1차분 키 표 ────────
const HELP_KEYS: [string, string][] = [
  ["J / K", "아래 · 위로 크게 스크롤"],
  ["← / →", "이전 · 다음 페이지"],
  ["T", "목차 열기"],
  ["F", "문서 검색 열기"],
  ["D", "PDF 다크 필터"],
  ["Esc", "팝업 · 도움말 닫기"],
  ["?", "이 도움말"],
];
function HelpOverlay({ onClose }: { onClose: () => void }) {
  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.5)",
        zIndex: 2147483001,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        style={{
          width: 360,
          maxWidth: "90vw",
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 10,
          boxShadow: "0 8px 32px rgba(0,0,0,0.5)",
          padding: 16,
          color: "var(--text)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", marginBottom: 12 }}>
          <strong style={{ fontSize: 14 }}>키보드 단축키</strong>
          <button
            onClick={onClose}
            style={{ marginLeft: "auto", background: "transparent", border: "none", color: "var(--muted)", cursor: "pointer", fontSize: 16 }}
          >
            ×
          </button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "8px 12px", alignItems: "center" }}>
          {HELP_KEYS.map(([k, desc]) => (
            <Fragment key={k}>
              <kbd
                style={{
                  fontSize: 11,
                  fontFamily: "ui-monospace, monospace",
                  background: "rgba(0,0,0,.25)",
                  border: "1px solid var(--border)",
                  borderRadius: 4,
                  padding: "2px 6px",
                  textAlign: "center",
                }}
              >
                {k}
              </kbd>
              <span style={{ fontSize: 12, color: "var(--muted)" }}>{desc}</span>
            </Fragment>
          ))}
        </div>
        <div style={{ marginTop: 12, fontSize: 11, color: "var(--muted)", lineHeight: 1.5 }}>
          본문 텍스트를 드래그하면 형광펜 · 메모 · 인용 복사 · AI 질문 툴바가 나타납니다.
        </div>
      </div>
    </div>
  );
}

// ── 하이라이트 탭 목록(신 모델) — 클릭 시 뷰어 펼침 + 스크롤 ────────────────────
// paper-tabs의 "하이라이트" 탭 내용. 서버 초기 스냅샷(신 모델)을 색점·문장·메모·페이지로 보인다.
// 항목 클릭 → 브리지 jumpTo(page, rects[0].y): 리더 셸이 펼침 + scrollToPage 수행(상태 셸 소유).
// (라이브 동기화는 미대상 — 카드/도색은 annotation-layer 내부 state 소유. 목록은 초기 스냅샷.)
const COLOR_DOT: Record<string, string> = {
  yellow: "#ffe14d",
  green: "#8ff08a",
  pink: "#ff9ecf",
  blue: "#8fc4ff",
};

export function HighlightJumpList({ items }: { items: HighlightRow[] }) {
  const bridge = useContext(ReaderBridgeContext);
  if (items.length === 0) {
    return (
      <p style={{ fontSize: 14, color: "var(--muted)", margin: 0 }}>
        원문에서 문구를 드래그해 하이라이트를 만들어 보세요.
      </p>
    );
  }
  return (
    <ol style={{ padding: 0, margin: 0, listStyle: "none" }}>
      {items.map((h) => {
        const y0 = h.position?.rects?.[0]?.y ?? 0;
        return (
          <li key={h.id} style={{ borderBottom: "1px solid var(--border)" }}>
            <button
              onClick={() => bridge?.jumpTo?.(h.page, y0)}
              title="본문에서 보기"
              style={{
                display: "flex",
                gap: 8,
                alignItems: "flex-start",
                width: "100%",
                textAlign: "left",
                background: "transparent",
                border: "none",
                cursor: "pointer",
                padding: "8px 0",
                color: "var(--text)",
                fontSize: 13,
              }}
            >
              <span
                aria-hidden
                style={{
                  flex: "0 0 auto",
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  marginTop: 4,
                  background: COLOR_DOT[h.color] ?? COLOR_DOT.yellow,
                  border: "1px solid rgba(0,0,0,.25)",
                }}
              />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ color: "var(--muted)", marginRight: 6 }}>p.{h.page}</span>
                {h.selectedText.length > 200 ? `${h.selectedText.slice(0, 200)}…` : h.selectedText}
                {h.comment && (
                  <span style={{ display: "block", fontSize: 12, color: "var(--muted)", marginTop: 4, fontStyle: "italic" }}>
                    {h.comment}
                  </span>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
