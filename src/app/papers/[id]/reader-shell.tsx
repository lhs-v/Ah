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
//  4) references 로드: 팝오버 매칭용 참고문헌을 클라에서 1회 조회(page.tsx 수정 없이 —
//     viewer-shell이 하던 방식 유지). 정렬 배열이라 [n] 인덱스 불신 → 지문 매칭이 1차(§3.4).
//  5) 접힘 소유 + 점프 브리지: 접이식 원문의 접힘 상태를 여기서 소유하고(localStorage 지속),
//     하이라이트 탭이 항목 클릭 시 호출할 jumpTo(page, y)를 컨텍스트로 노출한다(펼침 → scrollToPage).
//
// AI 질문 로직은 Task 3에서 annotation-layer 카드로 이관 완료 → 이 셸엔 질문 UI가 없다.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { backLabel, backTarget, backLinkRedundant, withFrom, currentPathWithQuery } from "@/app/nav-back";
import SlimNavTabs, { COMPACT_TAB_HREFS } from "@/app/slim-nav";
import { FS, FS_BADGE, READ_FRAME_W, TWO_COL_MIN_W } from "@/app/home/home-scale";
import type { ReferenceRow } from "@/citations/references-view";
import Reader, { type ReaderApi, type PageRenderInfo } from "./reader";
import { LinkLayer } from "./link-layer";
import { AnchorLayer, jumpRatioOf, locateAnchorInReader, pulseAnchorMarks } from "./anchor-layer";
import type { ReaderAnchor } from "@/notes/anchor-color";
import AnnotationLayer, {
  type ReaderLike,
  type HighlightRow,
  type AnswerRow,
} from "./annotation-layer";
import CollapsibleViewer, { VIEWER_COLLAPSED_KEY } from "./collapsible-viewer";
import { useStoredFlag } from "./stored-flag";
import { isViewerCollapsed, viewerCollapsedCookie } from "./viewer-pref";
import ReaderRails from "./reader-rails";
import { loadProgress, saveProgress } from "@/viewer/reading-store";
import { apiCall } from "@/app/api-call";

// PDF 다크 필터 산식(참조 comfort.js .theme-dark 캔버스 필터) — 흰 배경 반전 + 색상 회전으로
// 원색을 복원. filter는 페이지 <canvas>에만 건다(오버레이 div엔 상속 안 됨).
// ── 하이라이트 blend 상호작용(육안 검증 항목) ──
// 하이라이트/검색 rects는 캔버스 위 별도 오버레이 div(mix-blend-mode:multiply)다. CSS filter는
// 합성 전 캔버스 렌더에 적용되므로, 오버레이의 multiply는 "반전된(어두운) 캔버스"를 상대로 블렌드된다.
// 밝은 형광펜 × 어두운 배경 = 탁하게 어두워질 수 있다(참조 comfort.js도 동일 한계 — 캔버스만 반전).
// 즉 순서는 "캔버스 invert → 그 위에 multiply". 다크에서 형광펜 가독성은 E2E 육안 확인 대상.
const DARK_FILTER = "invert(0.92) hue-rotate(180deg)";
const DARK_KEY = "reader:pdf-dark";
const ANCHOR_OVERLAY_KEY = "reader:anchor-overlay"; // H-1d 앵커 오버레이 상시 표시 토글(기본 on).
/** 저장소 글자 → 켜짐(useStoredFlag의 isOn — 모듈 상수라 렌더마다 새로 만들지 않는다). 다크는 "1"만 · 근거 밑줄은 "0"만 꺼짐(미설정 = on). */
const darkOf = (raw: string | null): boolean => raw === "1";
const anchorsOnOf = (raw: string | null): boolean => raw !== "0";
const SAVE_DEBOUNCE_MS = 1000; // 이어읽기 저장 디바운스(§3.6 Task 6).

// ── 점프 브리지 ──────────────────────────────────────────────────────────────
// 하이라이트 탭(paper-tabs 내부)과 리더 셸은 page.tsx에서 형제 트리다. "펼침 + 스크롤"은 셸이
// 소유하므로, 공용 조상 프로바이더가 셸이 채우는 가변 핸들을 탭에 노출한다(ref 유사 · 리렌더 무관).
// H-1d(요구 2) → 2026-11-26: revealAnchor — 노트 앵커 칩 클릭 시 그 인용의 **실제 자리**로 스크롤하고 그 밑줄에 펄스. 자리는 밑줄 도색과 같은
//   탐색(anchor-layer locateAnchorInReader — 저장된 쪽 → 앞뒤 쪽)으로 찾는다. 전엔 검증기의 어림 높이(글자 위치 ÷ 쪽 글자 수)로 점프해 실제
//   밑줄과 쪽 높이의 14%(중앙값) 어긋났다(사용자 "눌러도 보여 주는 위치가 애매"). 못 찾으면 저장된 쪽·어림 높이(옛 동작). 셸이 채우고 칩이 호출.
// H-1e 2차(PDF→개요 역방향): revealNoteSection — PDF 앵커 밑줄 클릭 시 개요 탭의 해당 섹션으로 스크롤+펄스.
//   PaperTabs가 채운다(개요 탭 활성화 + note-sec-{key}로 scrollIntoView). 개요 탭 밖이면 탭을 전환하고 이동.
//   방향이 반대다: jumpTo/revealAnchor는 개요→PDF, revealNoteSection은 PDF→개요.
// revealHighlights(2026-10-20 /review 은퇴): 헤더 "다음 행동"의 회수 단계(정리·재검토)가 같은 논문의 하이라이트 탭을 연다.
//   PaperTabs가 채운다(탭 소유자). 전엔 /review?paper=로 나갔다.
type JumpBridge = {
  jumpTo: ((page: number, yRatio: number) => void) | null;
  revealAnchor: ((page: number, quote: string, near: boolean, yRatio: number) => void) | null;
  revealNoteSection: ((sectionKey: string) => void) | null;
  revealHighlights: (() => void) | null;
};
export const ReaderBridgeContext = createContext<JumpBridge | null>(null);

/** page.tsx가 접이식 원문 + 정보 탭 영역을 감싸는 프로바이더. 셸이 jumpTo를 채우고 탭이 소비. */
export function ReaderBridgeProvider({ children }: { children: ReactNode }) {
  // 안정 참조 1개 — 셸이 .jumpTo·.revealAnchor를 세팅, 탭·칩이 호출. 값 변경이 리렌더를 유발하지 않도록 ref 유사.
  // revealNoteSection은 PaperTabs가 세팅(개요 탭 소유), anchor-layer 밑줄 클릭이 호출(PDF→개요 역방향).
  const bridge = useRef<JumpBridge>({ jumpTo: null, revealAnchor: null, revealNoteSection: null, revealHighlights: null });
  return <ReaderBridgeContext.Provider value={bridge.current}>{children}</ReaderBridgeContext.Provider>;
}

// ── 라이브 하이라이트 컨텍스트(수정 1) ────────────────────────────────────────────
// 문제: 하이라이트 탭 목록(HighlightJumpList)·탭 카운트가 "서버 초기 스냅숏"이라, 카드에서
// 생성/삭제/색변경/메모해도 우측 목록이 안 변하고 삭제 버튼도 없었다.
// 설계(상태 소유): annotation-layer가 하이라이트 상태의 단일 원천으로 남는다(생성·삭제의 fetch·
// 낙관 갱신·롤백 로직이 전부 거기 있음). ReaderSplit이 두 컬럼(리더 셸 · 정보 탭)의 공통 조상이므로,
// 여기서 "라이브 미러"(items) + 삭제 위임(remove)을 컨텍스트로 노출한다. 레이어는 items가 바뀔
// 때마다 onHighlightsChange로 미러를 갱신하고, 자신의 removeHighlight를 remove 슬롯에 등록한다.
// 탭 목록은 이 미러를 구독해 라이브 렌더 + 행 삭제(레이어의 DELETE 핸들러 재사용 — 중복 fetch 없음).
export type HighlightsLive = {
  items: HighlightRow[];
  remove: (id: string) => void; // 레이어의 removeHighlight 위임(본문 도색·카드·목록 단일 원천 삭제)
};
export const HighlightsLiveContext = createContext<HighlightsLive | null>(null);

// ── 분할 레이아웃(사용자 피드백) ─────────────────────────────────────────────
// 좌 50% 원문(리더 셸) · 우 50% 기능 공간(정보 탭 — D-2c 위키 합류 예정 자리). 히어로는 위에서
// 스크롤아웃되고, 이 분할은 sticky top:0·height 100vh로 화면을 꽉 채운다(둘 다 내부 스크롤).
// 접힘: 좌 패널이 얇은 스트립으로 접히고 우(탭)가 전폭을 차지한다(상태 키 paper:viewer:collapsed 유지).
// 접힘을 여기서 소유하는 이유: 분할 컬럼 폭과 셸의 접힘 표현이 한 상태여야 어긋나지 않는다.
// 좁은 폭(TWO_COL_MIN_W 960 미만 — 10-07 통일: 앱의 "두 칸/한 칸" 분기 하나, 옛 900): 분할 대신 세로 스택(원문 위·탭 아래) —
// 아래 <style> 미디어쿼리가 flex-direction 전환.
//
// page.tsx는 서버 컴포넌트라 접힘(클라 state)을 알 수 없다. 그래서 우측 탭을 tabs prop(ReactNode)으로
// 받아 이 클라 래퍼가 두 컬럼을 함께 배치한다 — 접힘 한 소유자를 유지하면서 서버 조립 탭을 품는다.
const SPLIT_CLASS = "reader-split";

// 슬림 상단 바 높이(수정 3). 분할의 sticky 높이 계산이 이 값을 뺀다.
const SLIM_BAR_H = 40;

/** 좁은 폭(세로 스택 — TWO_COL_MIN_W 미만)에선 원문 칸이 페이지 위쪽 한 칸이라, 아래 정보 탭에서 칩·하이라이트를 누르면 원문이 화면 밖이다 —
 *  원문 칸을 화면에 들인다(슬림 바 아래로 · 2026-11-26). 두 단(sticky 전체 높이)에선 원문이 늘 화면에 있어 아무것도 하지 않는다. */
function bringReaderIntoView() {
  const col = document.querySelector<HTMLElement>(".reader-split-left");
  if (!col) return;
  const top = col.getBoundingClientRect().top;
  if (top < 0 || top > window.innerHeight * 0.5) window.scrollTo({ top: window.scrollY + top - SLIM_BAR_H, behavior: "smooth" });
}

export default function ReaderSplit({
  tabs,
  noteAnchors,
  viewerCollapsed = false,
  reader = true,
  ...shellProps
}: {
  tabs: ReactNode;
  // 원문 칸(왼쪽 리더)을 여는가 — 서지만 있는 논문(본문 PDF가 없다 — 2026-11-25 src/papers/no-pdf.ts)은 열 PDF가 없어 칸을 두지 않고 정보 탭이 폭 전체를 쓴다
  //   (열면 리더가 "PDF를 열 수 없습니다"를 그린다). 기본 true.
  reader?: boolean;
  // 원문 접힘의 서버 사본(쿠키 — viewer-pref.ts · page.tsx가 읽는다). 서버 그림과 수화 첫 그림이 이 값이다.
  viewerCollapsed?: boolean;
  paperId: string;
  paperTitle: string | null;
  initialHighlights: HighlightRow[];
  initialAnswers: AnswerRow[];
  resume?: boolean;
  // H-1d: 노트 앵커 PDF 오버레이 목록(page.tsx가 note.sections를 flattenNoteAnchors로 평탄화해 주입).
  //   노트 없으면 빈 배열 — 레이어는 아무것도 그리지 않는다.
  noteAnchors?: ReaderAnchor[];
  // (구 worldSentences("세상의 밑줄" PDF 오버레이)는 07-17 제거 — 국소화 실측 5.9%로 무의미.
  //  피인용 문맥은 정보 탭의 "피인용" 탭이 전량 표시한다.)
}) {
  const { paperId, paperTitle } = shellProps;
  // W2-1(?from= 규약): 어디서 왔든 그곳으로 1단계 복귀 — from 없거나 무효면 서재 폴백(referrer 폴백 없음).
  //   useSearchParams 대신 마운트 후 window 1회 시딩(graph3 ?h= 패턴) — Suspense 경계 요구·SSR 불일치 회피.
  const [back, setBack] = useState("/library");
  useEffect(() => {
    setBack(backTarget(new URLSearchParams(window.location.search).get("from"), "/library"));
  }, []);
  // 지도에서 점화의 ?from= — 지금 주소(쿼리 포함)로 돌아오게. 서버엔 쿼리가 없어(currentPathWithQuery 폴백) 첫 그림을 같은 값으로 두고 마운트 뒤에
  //   채운다(같은 시딩 — 렌더 중에 window를 읽으면 `?x=1` 같은 주소에서 수화 속성이 어긋나 React가 서버 값을 그대로 둔다, 2026-11-18).
  const [here, setHere] = useState(`/papers/${paperId}`);
  useEffect(() => {
    setHere(currentPathWithQuery(`/papers/${paperId}`));
  }, [paperId]);
  // 원문 접힘 — 정본은 브라우저 저장소지만 렌더 중에는 읽지 않는다(stored-flag.ts — 2026-11-18 수화 어긋남). 서버 그림·수화 첫 그림은 쿠키 사본
  //   (viewerCollapsed — page.tsx가 읽는다)이라 접어 둔 사용자도 첫 그림부터 접힌 채다. 수화 뒤 저장소 값으로 맞추고, 바뀔 때마다 쿠키를 다시 적는다
  //   (쿠키가 생기기 전에 접어 둔 사용자는 첫 방문 한 번만 펼침 → 접힘).
  const [collapsed, setCollapsedPersist] = useStoredFlag(VIEWER_COLLAPSED_KEY, isViewerCollapsed, viewerCollapsed);
  useEffect(() => {
    try {
      document.cookie = viewerCollapsedCookie(collapsed);
    } catch {
      // 쿠키가 막힌 창 — 첫 그림만 펼친 채로 남는다
    }
  }, [collapsed]);

  // ── 라이브 하이라이트 미러(수정 1) ──────────────────────────────────────────
  // 초기값 = 서버 스냅숏. 셸 안 annotation-layer가 items 변경마다 이 미러를 갱신하고(onHighlightsChange),
  // 자신의 removeHighlight를 deleteRef에 등록한다. 우측 정보 탭(HighlightJumpList·카운트)이 이 미러를 구독.
  const [liveHighlights, setLiveHighlights] = useState<HighlightRow[]>(shellProps.initialHighlights);
  // 삭제 위임 슬롯 — 레이어가 채운다(안정 참조라 값 변경이 리렌더를 유발하지 않음).
  const deleteRef = useRef<(id: string) => void>(() => {});
  const removeHighlight = useCallback((id: string) => deleteRef.current(id), []);
  const highlightsLive = useMemo<HighlightsLive>(
    () => ({ items: liveHighlights, remove: removeHighlight }),
    [liveHighlights, removeHighlight],
  );

  return (
    <HighlightsLiveContext.Provider value={highlightsLive}>
      {/* ── 슬림 상단 바(수정 3): ← 서재 · 현재 문서 제목(항상 보이는 앵커) · 지도에서 점화 → ──
          기존 히어로 우상단의 링크 2개를 여기로 재배치했다. 스티키라 스크롤해도 앵커가 남는다. */}
      <div
        className="reader-slim-bar"
        style={{
          // 간격·여백은 globals.css .reader-slim-bar(600 아래는 좁게 — 2026-11-27 Reflow: 320에서 6px 넘쳤다).
          position: "sticky",
          top: 0,
          zIndex: 20,
          height: SLIM_BAR_H,
          display: "flex",
          alignItems: "center",
          background: "var(--surface)",
          borderBottom: "1px solid var(--border)",
        }}
      >
        {/* G-3: compact 탭(Home·Library·Graph)이 커버하는 맨 경로 복귀는 백링크 중복 — 숨김(규약 2를 백링크에도). */}
        {!backLinkRedundant(back, COMPACT_TAB_HREFS) && (
        <a href={back} style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none", flex: "0 0 auto", whiteSpace: "nowrap" }}>
          {backLabel(back)}
        </a>
        )}
        {/* G-3 D(규약 1): 전역 nav 숨김의 대가로 슬림바 안 인라인 탭(3칸+⌘K) — 리더는 세로 공간이
            본문 판독 면적에 직결되는 유일한 화면이라 남긴 의도된 예외(3라운드에서 지도는 전역 바로 통일). */}
        <SlimNavTabs />
        <span
          title={paperTitle ?? undefined}
          style={{
            flex: 1,
            minWidth: 0,
            fontSize: FS[0],
            color: "var(--text)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {paperTitle ?? "(제목 인식 중)"}
        </span>
        <a
          href={withFrom(`/graph?focus=${paperId}`, here)}
          style={{
            flex: "0 0 auto",
            fontSize: FS[0],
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
        {/* 좁은 폭 폴백: TWO_COL_MIN_W(960) 미만에서 세로 스택(max-width = 분기 − 1 — 홈·인박스의 min-width 960과 같은 경계).
            sticky/100vh를 풀고 두 컬럼이 자연 높이로 쌓여 페이지가 스크롤.
            접힘 시 좌 스트립만 남기는 규칙은 인라인 flex(collapsed)로 처리하므로 미디어쿼리는 방향만 담당. */}
        <style>{`
          @media (max-width: ${TWO_COL_MIN_W - 1}px) {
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
            /* 2026-11-26 실측: 위 min-height는 인라인 minHeight 0에 져서 원문 칸이 166px(스크롤 칸 130px)로 접혀 있었다 — 칩을 눌러도 안 보였다.
               펼친 원문 칸은 높이를 고정한다(안쪽 섹션의 height:100%가 기댈 높이 — 최소 높이만으론 내용 높이로 접힌다). 접힌 칸은 그대로. */
            .${SPLIT_CLASS} > .reader-split-left:not([data-collapsed="1"]) {
              height: 70vh !important;
              min-height: 70vh !important;
            }
          }
        `}</style>

        {/* 좌: 원문(리더 셸). 접힘 시 얇은 스트립(width auto)만 남고, 펼침 시 50% 차지. 서지만 있는 논문은 칸이 없다(reader false). */}
        {reader && <div
          className="reader-split-left"
          data-collapsed={collapsed ? "1" : "0"}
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
          <ReaderShell
            {...shellProps}
            noteAnchors={noteAnchors ?? []}
            resume={shellProps.resume ?? false}
            collapsed={collapsed}
            setCollapsed={setCollapsedPersist}
            onHighlightsChange={setLiveHighlights}
            registerDelete={(fn) => {
              deleteRef.current = fn;
            }}
          />
        </div>}

        {/* 우: 기능 공간(정보 탭 — 개요/참고문헌/하이라이트. D-2c 위키가 합류 예정). 자체 세로 스크롤. */}
        <div
          className="reader-split-right"
          style={{
            flex: collapsed || !reader ? "1 1 auto" : "1 1 50%",
            // 원문 칸이 없으면(서지만 있는 논문) 정보 탭이 화면 전폭으로 늘지 않게 읽기 틀 폭(READ_FRAME_W 864 — 깊이 읽기 화면과 같은 틀)으로 가운데에.
            ...(reader ? {} : { maxWidth: READ_FRAME_W, margin: "0 auto", width: "100%" }),
            minWidth: 0,
            minHeight: 0,
            overflow: "auto",
          }}
        >
          {tabs}
        </div>
      </div>
    </HighlightsLiveContext.Provider>
  );
}

// ── 리더 셸 본체 ─────────────────────────────────────────────────────────────
function ReaderShell({
  paperId,
  paperTitle,
  initialHighlights,
  initialAnswers,
  resume,
  noteAnchors,
  collapsed,
  setCollapsed,
  onHighlightsChange,
  registerDelete,
}: {
  paperId: string;
  paperTitle: string | null;
  initialHighlights: HighlightRow[];
  initialAnswers: AnswerRow[];
  resume: boolean;
  // H-1d: 노트 앵커 PDF 오버레이 목록.
  noteAnchors: ReaderAnchor[];
  // 접힘은 상위 ReaderSplit이 소유(분할 컬럼 폭을 함께 제어해야 하므로). 셸은 controlled 소비자.
  collapsed: boolean;
  setCollapsed: (next: boolean) => void;
  // 수정 1: 라이브 하이라이트 미러 갱신 통지 + 레이어 삭제 함수 등록(정보 탭이 재사용).
  onHighlightsChange: (list: HighlightRow[]) => void;
  registerDelete: (fn: (id: string) => void) => void;
}) {
  const [api, setApi] = useState<ReaderApi | null>(null);
  // 브리지 클로저가 항상 최신 api를 보게 하는 ref(효과 재실행 타이밍·HMR 스테일 캡처 무관 — 하이라이트
  // 목록/칩 클릭이 렌더 시점과 무관하게 리더를 조작).
  const apiRef = useRef<ReaderApi | null>(api);
  apiRef.current = api;
  const [references, setReferences] = useState<ReferenceRow[]>([]);
  const bridge = useContext(ReaderBridgeContext);
  // H-1d 앵커 오버레이 상시 표시 on/off(기본 on). 원문 판독 방해를 우려한 사용자 토글(localStorage 지속).
  //   렌더 중에 저장소를 읽지 않는다(stored-flag.ts — 서버 그림·수화 첫 그림은 기본 on, 수화 뒤 저장소 값).
  const [anchorsOn, setAnchorsOn] = useStoredFlag(ANCHOR_OVERLAY_KEY, anchorsOnOf, true);
  const toggleAnchors = useCallback(() => setAnchorsOn(!anchorsOn), [anchorsOn, setAnchorsOn]);
  // 앵커 펄스(요구 2): 진행 중 폴링 취소 슬롯(연타 시 이전 폴링 취소). 펄스 적용은 pulseAnchorMarks가 담당.
  const anchorPulseCancelRef = useRef<() => void>(() => {});
  // PDF→개요 역방향(H-1e 2차): PDF 앵커 밑줄 클릭 → 개요 탭의 해당 섹션으로. PaperTabs가 채운 브리지 슬롯 호출.
  //   bridge는 안정 참조라 마운트 시점 캡처로 충분(값은 PaperTabs가 나중에 채우고, 클릭 시점에 .current를 읽는 게 아니라
  //   객체 자체가 안정이라 프로퍼티 최신값을 본다).
  const onAnchorClick = useCallback(
    (sectionKey: string) => {
      bridge?.revealNoteSection?.(sectionKey);
    },
    [bridge],
  );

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
  //   렌더 중에 저장소를 읽지 않는다(stored-flag.ts — 서버 그림·수화 첫 그림은 꺼짐, 수화 뒤 저장소 값. 원문 캔버스는 수화 뒤에 그려져 튀는 그림이 없다).
  const [dark, setDark] = useStoredFlag(DARK_KEY, darkOf, false);
  const toggleDark = useCallback(() => setDark(!dark), [dark, setDark]);

  // (구 "세상의 밑줄" 토글·레이어·패널은 07-17 제거 — 국소화 5.9% 실측으로 무의미. 피인용 탭이 대체.)

  // (제거) 포커스 룰러·도움말 오버레이·md 내보내기 버튼 — 사용자 실증: 룰러/도움말은 의미 없음,
  //  내보내기는 맥락상 하이라이트 탭 상단으로 이관(paper-tabs). 셸은 진행바·다크 필터·단축키만 유지.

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
    void apiCall<unknown>(`/api/papers/${paperId}/references`, "GET").then((r) => {
      if (!cancelled && r.ok && Array.isArray(r.data)) setReferences(r.data as ReferenceRow[]);
    });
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

  // 점프 브리지 등록: 하이라이트 탭 클릭 → 펼침 + 해당 페이지/y로 스크롤. 브리지 클로저는 apiRef로
  // 최신 api를 보므로(스테일 캡처 무관) 마운트 1회 등록으로 충분(bridge·setCollapsed만 의존).
  // revealAnchor(2026-11-26)도 함께 등록 — 칩 클릭 시 그 인용의 실제 자리로 스크롤 + 그 밑줄에 펄스(pulseAnchorMarks).
  useEffect(() => {
    if (!bridge) return;
    bridge.jumpTo = (page: number, yRatio: number) => {
      setCollapsed(false); // 접혀 있으면 펼친다(좌 패널 복원)
      // 펼침(display 전환) 직후 레이아웃이 잡히도록 다음 프레임에 스크롤. 좁은 폭이면 원문 칸부터 화면에(bringReaderIntoView).
      requestAnimationFrame(() => {
        bringReaderIntoView();
        requestAnimationFrame(() => apiRef.current?.scrollToPage(page, yRatio));
      });
    };
    bridge.revealAnchor = (page: number, quote: string, near: boolean, yRatio: number) => {
      setCollapsed(false);
      anchorPulseCancelRef.current(); // 이전 탐색·폴링 취소(연타)
      const a = apiRef.current;
      if (!a) return;
      let cancelled = false;
      anchorPulseCancelRef.current = () => {
        cancelled = true;
      };
      void (async () => {
        // 실제 자리 — 밑줄 도색과 같은 탐색. 못 찾으면(또는 읽기 실패) 저장된 쪽·어림 높이(옛 동작).
        const spot = await locateAnchorInReader(a, page, quote, near).catch(() => null);
        const size = spot ? await a.pageSizeAt1(spot.page).catch(() => null) : null;
        if (cancelled) return;
        const target = spot && size ? { page: spot.page, y: jumpRatioOf(spot.rects, size.height) } : { page, y: yRatio };
        // 펼침(display 전환) 직후 레이아웃이 잡히도록 다음 프레임에 스크롤(jumpTo와 같은 이유) — 좁은 폭이면 원문 칸부터 화면에.
        requestAnimationFrame(() => {
          bringReaderIntoView();
          requestAnimationFrame(() => apiRef.current?.scrollToPage(target.page, target.y));
        });
        // pulseAnchorMarks가 자체 폴링으로 "마크가 나타날 때까지" 재시도한다(스크롤·지연 렌더·async build 완료를 폴링이 흡수). 마크는 찾은 쪽에 있다.
        anchorPulseCancelRef.current = pulseAnchorMarks((p) => a.getOverlay(p), target.page, quote);
      })();
    };
    return () => {
      if (bridge) {
        bridge.jumpTo = null;
        bridge.revealAnchor = null;
      }
      anchorPulseCancelRef.current();
    };
    // apiRef는 안정 참조라 deps에서 제외(최신 api는 .current로 읽음). bridge·setCollapsed 변경 시만 재등록.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, setCollapsed]);

  // I1 딥링크: #hl-{id} 해시로 진입 시 해당 하이라이트 페이지로 스크롤.
  // api 준비(pdf 로드) 후 1회 실행. 기존 jumpTo 경로와 동일 패턴(펼침 + double-rAF scrollToPage).
  useEffect(() => {
    if (!api) return;
    const hash = typeof window !== "undefined" ? window.location.hash : "";
    if (!hash.startsWith("#hl-")) return;
    const hlId = hash.slice(4); // "#hl-" 제거
    const hit = initialHighlights.find((h) => h.id === hlId);
    if (!hit) return;
    const yRatio = hit.position.rects[0]?.y ?? 0;
    setCollapsed(false);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        api.scrollToPage(hit.position.page, yRatio);
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  // P0 개인 연구 루프: "이어 읽기" 액션이 실제 저장 위치에서 재개되도록 한다.
  // 하이라이트 딥링크가 있으면 더 구체적인 목적지(#hl-)가 우선한다.
  // 위 #hl- 효과와 같은 계약: **접힌 뷰어를 먼저 펼친다** — 접어 둔 사용자에게 스크롤만 하면
  // 무동작으로 보인다(리뷰 라운드 1, I-1). setCollapsed는 useCallback 안정 참조라 deps에 둔다.
  useEffect(() => {
    if (!api || !resume) return;
    const hash = typeof window !== "undefined" ? window.location.hash : "";
    if (hash.startsWith("#hl-")) return;
    const progress = loadProgress(paperId);
    if (!progress || progress.ratio <= 0) return;
    setCollapsed(false);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        api.scrollToPage(progress.page, 0);
      });
    });
  }, [api, paperId, resume, setCollapsed]);

  // ── 단축키(J/K·←/→·T·F·D) ─────────────────────────────────────────────────
  // 안정 콜백 유지를 위해 최신 api·핸들러를 ref로 본다(리스너는 1회 등록). 입력/텍스트에어리어
  // /contenteditable 포커스 중엔 무시. (제거: ?·도움말 — 사용자 실증상 의미 없음.)
  const shortcutRef = useRef({ api, toggleDark });
  shortcutRef.current = { api, toggleDark };
  const [railToggleTab, setRailToggleTab] = useState<{ tab: "toc" | "search"; n: number } | null>(null);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && t.closest("input, textarea, select, [contenteditable]")) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const s = shortcutRef.current;
      const a = s.api;
      switch (e.key) {
        // j/k = 한 화면 스크롤(감사 B5 A110). 한 건씩 넘기는 인박스 무대(/inbox)는 ←/→로 카드를 넘기고 판정 단축키가 없다 —
        // 리더는 덱이 아니라 읽기 화면이라 현행을 유지한다.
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

        {/* 편의 툴바(우상단): PDF 다크 필터 · 노트 앵커 오버레이 토글(H-1d). */}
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
          {/* 앵커 오버레이 토글은 그릴 앵커가 있을 때만 노출(노트 없으면 무의미한 버튼 감춤). 기본 on. */}
          {noteAnchors.length > 0 && (
            <ToolButton
              title="노트 근거를 원문에 밑줄로 표시 (섹션색)"
              active={anchorsOn}
              onClick={toggleAnchors}
              label="✍ 근거" // 감사 B5 A102 — "앵커"는 지도 앵커(색·구성)의 말이다
            />
          )}
          <ToolButton title="PDF 다크 필터 (D)" active={dark} onClick={toggleDark} label="🌙 다크" />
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
        {/* H-1d 노트 앵커 오버레이 — 노트 앵커가 있을 때만 장착. link-layer와 오버레이 슬롯을 공유하되
            고유 클래스(.ah-anchor-layer)·z-index 2·pointerEvents:none로 링크(z4)·형광펜과 불충돌. */}
        {api && noteAnchors.length > 0 && (
          <AnchorLayer
            api={api}
            anchors={noteAnchors}
            enabled={anchorsOn}
            registerPageRendered={registerPageRendered}
            onAnchorClick={onAnchorClick}
          />
        )}
        {api && readerLike && (
          <AnnotationLayer
            paperId={paperId}
            initialHighlights={initialHighlights}
            initialAnswers={initialAnswers}
            reader={readerLike}
            registerPageRendered={registerPageRendered}
            onHighlightsChange={onHighlightsChange}
            registerDelete={registerDelete}
          />
        )}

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
        height: 32,
        padding: "0 10px",
        borderRadius: 6,
        border: "1px solid var(--border)",
        background: active ? "var(--accent-teal)" : "var(--surface)",
        color: active ? "#04201f" : "var(--text)",
        cursor: "pointer",
        fontSize: FS[0],
        lineHeight: 1,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 4,
        whiteSpace: "nowrap",
        boxShadow: "0 1px 4px rgba(0,0,0,.35)",
      }}
    >
      {label}
    </button>
  );
}

// ── 하이라이트 탭 목록(신 모델) — 라이브 · 클릭 점프 · 행 삭제 ─────────────────────
// paper-tabs의 "하이라이트" 탭 내용. 수정 1: 서버 스냅숏 대신 라이브 컨텍스트(HighlightsLiveContext)를
// 구독한다 → 카드에서 생성/삭제/색변경/메모가 즉시 반영된다. props.items는 SSR 초기값(하이드레이션
// 전 · 컨텍스트 부재 시 폴백). 항목 클릭 → 브리지 jumpTo(page, rects[0].y): 셸이 펼침 + scrollToPage.
// 행 삭제는 컨텍스트의 remove(레이어 removeHighlight 위임) 재사용 — 본문 도색·카드·목록 단일 원천.
const COLOR_DOT: Record<string, string> = {
  yellow: "#ffe14d",
  green: "#8ff08a",
  pink: "#ff9ecf",
  blue: "#8fc4ff",
};

// 주목 교차 세상 문장 1건(서버 crossHitsByHighlight 결과의 직렬화형).
export type HighlightCross = { source: "reception" | "mention"; text: string; origin: string | null; score: number };

export function HighlightJumpList({
  items,
  crossByHighlight,
}: {
  items: HighlightRow[];
  // highlightId → 세상의 인용 근접 문장들(E-4 §5). 서버 스냅숏(라이브 생성분은 다음 로드에 반영).
  crossByHighlight?: Record<string, HighlightCross[]>;
}) {
  const bridge = useContext(ReaderBridgeContext);
  const live = useContext(HighlightsLiveContext);
  // 라이브 미러가 있으면 그것이 단일 원천. 없으면(SSR·컨텍스트 밖) 서버 스냅숏 props.
  const list = live?.items ?? items;
  if (list.length === 0) {
    return (
      <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>
        원문에서 문구를 드래그해 하이라이트를 만들어 보세요.
      </p>
    );
  }
  return (
    <ol style={{ padding: 0, margin: 0, listStyle: "none" }}>
      {list.map((h) => {
        const y0 = h.position?.rects?.[0]?.y ?? 0;
        const cross = crossByHighlight?.[h.id];
        return (
          <li
            key={h.id}
            style={{ borderBottom: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: 0 }}
          >
          <div style={{ display: "flex", alignItems: "flex-start", gap: 4 }}>
            <button
              onClick={() => bridge?.jumpTo?.(h.page, y0)}
              title="본문에서 보기"
              style={{
                display: "flex",
                gap: 8,
                alignItems: "flex-start",
                flex: 1,
                minWidth: 0,
                textAlign: "left",
                background: "transparent",
                border: "none",
                cursor: "pointer",
                padding: "8px 0",
                color: "var(--text)",
                fontSize: FS[0],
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
                  <span style={{ display: "block", fontSize: FS[0], color: "var(--muted)", marginTop: 4, fontStyle: "italic" }}>
                    {h.comment}
                  </span>
                )}
              </span>
            </button>
            {/* 행 삭제(카드와 동일 2단계: 🗑 → "삭제?") — 라이브 미러가 있을 때만 노출(remove 위임 필요). */}
            {live && <HighlightRowDelete onDelete={() => live.remove(h.id)} />}
          </div>
          {/* 주목 교차 배지(E-4 §5): 이 밑줄이 세상의 인용 문맥과 근접하면 "세상 N회 근접" — 클릭 시 펼침. */}
          {cross && cross.length > 0 && <HighlightCrossPanel hits={cross} />}
          </li>
        );
      })}
    </ol>
  );
}

// ── 주목 교차 배지+팝오버(E-4 §5) ─────────────────────────────────────────────
// "세상 N회 근접" 배지(teal 계열) → 클릭 시 세상 문장·출처를 카드 문법(어두운 카드)으로 펼친다.
// 탭은 세로 스크롤 컬럼이라 뷰포트 fixed 대신 행 아래 인라인 펼침(citation-popover의 카드 톤 재사용).
function HighlightCrossPanel({ hits }: { hits: HighlightCross[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ paddingBottom: 8 }}>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title="세상의 인용 문맥과 근접한 밑줄 — 클릭해 문장 보기"
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 5,
          fontSize: FS_BADGE,
          padding: "2px 8px",
          borderRadius: 999,
          border: "1px solid var(--accent-teal)",
          background: "transparent",
          color: "var(--accent-teal)",
          cursor: "pointer",
          lineHeight: 1.4,
          marginLeft: 18, // 색점 폭만큼 들여 정렬
        }}
      >
        <span aria-hidden>◈</span>
        세상 {hits.length}회 근접
        <span aria-hidden style={{ opacity: 0.7 }}>{open ? "▲" : "▾"}</span>
      </button>
      {open && (
        <ul
          style={{
            listStyle: "none",
            margin: "8px 0 2px 18px",
            padding: 10,
            display: "flex",
            flexDirection: "column",
            gap: 10,
            background: "rgba(12,16,32,0.6)",
            border: "1px solid var(--border)",
            borderRadius: 8,
          }}
        >
          {hits.map((hit, i) => (
            <li key={i} style={{ fontSize: FS[0], lineHeight: 1.5, color: "var(--text)" }}>
              <div>{hit.text.length > 320 ? `${hit.text.slice(0, 320)}…` : hit.text}</div>
              <div style={{ fontSize: FS_BADGE, color: "var(--muted)", marginTop: 3, display: "flex", gap: 6 }}>
                <span>{hit.source === "reception" ? "세상의 인용" : "본문 언급"}</span>
                {hit.origin && <span>· {hit.origin}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// 목록 행의 2단계 삭제 버튼(카드 삭제와 동일 어포던스). 첫 클릭 → "삭제?", 재클릭 → 실행, blur 취소.
function HighlightRowDelete({ onDelete }: { onDelete: () => void }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <button
      onClick={() => {
        if (confirm) onDelete();
        else setConfirm(true);
      }}
      onBlur={() => setConfirm(false)}
      title="하이라이트 삭제"
      style={{
        flex: "0 0 auto",
        marginTop: 6,
        background: "transparent",
        border: "1px solid " + (confirm ? "#e05d5d" : "transparent"),
        borderRadius: 6,
        color: confirm ? "#e05d5d" : "var(--muted)",
        cursor: "pointer",
        fontSize: FS[0],
        padding: "2px 6px",
        whiteSpace: "nowrap",
        lineHeight: 1.4,
      }}
    >
      {confirm ? "삭제?" : "🗑"}
    </button>
  );
}
