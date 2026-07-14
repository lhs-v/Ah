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

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ReferenceRow } from "@/citations/references-view";
import Reader, { type ReaderApi, type PageRenderInfo } from "./reader";
import { LinkLayer } from "./link-layer";
import AnnotationLayer, {
  type ReaderLike,
  type HighlightRow,
  type AnswerRow,
} from "./annotation-layer";
import CollapsibleViewer, { VIEWER_COLLAPSED_KEY } from "./collapsible-viewer";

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

// ── 리더 셸 본체 ─────────────────────────────────────────────────────────────
export default function ReaderShell({
  paperId,
  paperTitle,
  initialHighlights,
  initialAnswers,
}: {
  paperId: string;
  paperTitle: string | null;
  initialHighlights: HighlightRow[];
  initialAnswers: AnswerRow[];
}) {
  const [api, setApi] = useState<ReaderApi | null>(null);
  const [references, setReferences] = useState<ReferenceRow[]>([]);
  const bridge = useContext(ReaderBridgeContext);

  // 접힘 소유(controlled) — 하이라이트 탭 점프가 "펼침"을 트리거해야 하므로 상태를 끌어올린다.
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
      paperTitle: paperTitle ?? undefined,
    };
  }, [api, paperTitle]);

  // 점프 브리지 등록: 하이라이트 탭 클릭 → 펼침 + 해당 페이지/y로 스크롤. api 준비 후에만 유효.
  useEffect(() => {
    if (!bridge) return;
    bridge.jumpTo = (page: number, yRatio: number) => {
      setCollapsedPersist(false); // 접혀 있으면 펼친다
      // 펼침(display 전환) 직후 레이아웃이 잡히도록 다음 프레임에 스크롤.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => api?.scrollToPage(page, yRatio));
      });
    };
    return () => {
      if (bridge) bridge.jumpTo = null;
    };
  }, [bridge, api, setCollapsedPersist]);

  return (
    <CollapsibleViewer collapsed={collapsed} onToggle={() => setCollapsedPersist(!collapsed)}>
      {/* 리더 스크롤러는 position:absolute inset:0 → 부모가 position:relative·정의된 높이 필요.
          collapsible 본문(85vh flex)의 자식으로서 flex:1·relative로 채운다. */}
      <div style={{ position: "relative", flex: 1, minWidth: 0 }}>
        <Reader pdfUrl={`/api/papers/${paperId}/pdf`} onReady={onReady} onPageRendered={onPageRendered} />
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
      </div>
    </CollapsibleViewer>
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
