"use client";

import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { exportMarkdown } from "@/viewer/export-md";
import { noteSectionElementId } from "@/notes/types";
import { withPaperTab, type PaperTab } from "@/papers/tabs";
import { VisitBeacon } from "@/app/visit-beacon";
import type { HighlightRow, AnswerRow } from "./annotation-layer";
import { HighlightsLiveContext, ReaderBridgeContext } from "./reader-shell";
import { FS, PAGE_PAD } from "@/app/home/home-scale";

/** 보이는 탭을 주소에 적는다(2026-11-26) — `?tab=` 바로 가기·새로 고침·주소 복사가 같은 탭을 연다. replaceState라 뒤로 가기 기록을 쌓지 않고
 *  (탭은 화면 안의 전환이다) 서버를 다시 부르지 않는다(Next가 받아 주는 정식 경로). 다른 매개변수(from·resume)는 그대로, 해시(#note-sec-…)는
 *  버린다 — 개요 절의 자리라 탭을 바꾸면 뜻이 없다. */
function syncTabToUrl(tab: PaperTab) {
  const { pathname, search, hash } = window.location;
  const next = withPaperTab(search, tab);
  if (next !== search || hash !== "") window.history.replaceState(null, "", `${pathname}${next}`);
}

// PDF→개요 역점프(H-1e 2차) 섹션 펄스 — note-view 섹션에 잠깐 좌측 accent 글로우. 셸 안 anchor-layer의
//   펄스와 별개(그건 PDF 밑줄, 이건 개요 섹션). 자족 CSS 1회 주입. reduced-motion이면 정적 강조로 폴백.
const NOTE_SECTION_PULSE_CLASS = "ah-note-sec-pulse";
const NOTE_SECTION_PULSE_CSS = `
.${NOTE_SECTION_PULSE_CLASS} {
  animation: ah-note-sec-pulse 1100ms ease-out 1;
  border-radius: 4px;
}
@keyframes ah-note-sec-pulse {
  0%   { box-shadow: 0 0 0 0 rgba(93,192,168,0); background: rgba(93,192,168,0); }
  20%  { box-shadow: -6px 0 0 0 var(--accent-teal); background: rgba(93,192,168,0.10); }
  100% { box-shadow: 0 0 0 0 rgba(93,192,168,0); background: rgba(93,192,168,0); }
}
@media (prefers-reduced-motion: reduce) {
  .${NOTE_SECTION_PULSE_CLASS} { animation: none; outline: 2px solid var(--accent-teal); }
}
`;

/** 개요 섹션 요소로 스크롤 + 펄스(PDF 앵커 역점프의 도착 동작). 요소가 아직 없으면(탭 전환 직후 렌더 전)
 *  짧게 폴링해 나타나면 실행. 반환: 진행 중 폴링 취소 함수(연타 시 이전 취소). 순수 DOM — 셸 상태 불필요. */
function revealNoteSectionInDom(sectionKey: string): () => void {
  const id = noteSectionElementId(sectionKey);
  const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const run = (el: HTMLElement) => {
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    el.classList.remove(NOTE_SECTION_PULSE_CLASS);
    void el.offsetWidth; // reflow로 애니메이션 재시작(연타 대응)
    el.classList.add(NOTE_SECTION_PULSE_CLASS);
    window.setTimeout(() => el.classList.remove(NOTE_SECTION_PULSE_CLASS), 1200);
  };
  const tryOnce = (): boolean => {
    const el = document.getElementById(id);
    if (!el) return false;
    run(el);
    return true;
  };
  if (tryOnce()) return () => {};
  // 탭 전환(setActive) 직후엔 개요 패널이 아직 마운트 전일 수 있다 → 짧게 폴링(최대 ~1.5s).
  let ticks = 0;
  const iv = window.setInterval(() => {
    ticks++;
    if (tryOnce() || ticks >= 30) window.clearInterval(iv);
  }, 50);
  return () => window.clearInterval(iv);
}

/**
 * 정보 탭 바 (D-2u Task 3): 개요 | 참고문헌 N | 하이라이트 N.
 *
 * 내용은 서버(page.tsx)에서 조립해 prop 으로 주입한다 — 이 컴포넌트는 선택 상태만 소유.
 * 활성 탭은 하단 2px teal 보더로 표시.
 *
 * 탭 바로 가기(2026-11-26 — 인용 맥락 쓰임 점검 ③): 첫 탭은 주소의 `?tab=`(page.tsx가 parsePaperTab으로 읽어 initialTab으로 — 서버 그림부터 그 탭)이고,
 * 탭을 바꾸면 주소의 tab도 바뀐다(syncTabToUrl). 보이는 탭은 2초 비콘으로 센다(VisitBeacon tab → paper_tab_visits — 피인용 탭을 실제로 여는지).
 *
 * D-2r 후속(재구성):
 *  - header: 탭 바 "위" 고정 영역으로 승격된 문서 헤더(제목·저자·연도·venue·org·계량). 어느 탭에서도
 *    보인다. 기존엔 개요 탭 안에 있었으나(스크롤·탭 전환 시 사라짐), 문서 정체성 앵커라 상시 노출한다.
 *  - md 내보내기 버튼을 하이라이트 탭 상단 우측으로 이관(맥락이 그곳 — 셸 우상단에서 제거).
 *
 * 개요 탭은 D-2c 위키 뷰의 예약석이다. 위키 뷰가 붙으면 overview prop 을 위키 렌더로 교체한다.
 */
export default function PaperTabs({
  initialTab,
  referenceCount,
  citedByCount,
  highlightCount,
  header,
  overview,
  relations,
  references,
  citedBy,
  highlights,
  exportData,
}: {
  // 첫 탭 — 주소의 ?tab=(page.tsx parsePaperTab · 없거나 모르는 값이면 개요).
  initialTab: PaperTab;
  referenceCount: number;
  // 피인용 탭(07-17 — 구 세상의 밑줄 대체): 수집된 문맥 "문장" 수(그룹 수 아님 — 총 피인용과 혼동 방지).
  citedByCount: number;
  highlightCount: number;
  // 탭 바 위 고정 헤더(제목·저자·계량 등) — 어느 탭에서도 보인다.
  header: ReactNode;
  overview: ReactNode;
  // 관계 탭(Cites/Cited by·계보) — 개요 다음 순서.
  relations: ReactNode;
  references: ReactNode;
  citedBy: ReactNode;
  highlights: ReactNode;
  // 하이라이트 탭 상단 "내보내기 .md" 버튼용 데이터(서버 초기 스냅샷 + 최신 GET 보정).
  exportData: {
    paperId: string;
    paperTitle: string | null;
    initialHighlights: HighlightRow[];
    initialAnswers: AnswerRow[];
  };
}) {
  const [active, setActive] = useState<PaperTab>(initialTab);
  // 같은 논문 안에서 ?tab=이 다른 주소로 클라 이동하면 서버가 새 initialTab을 준다 — 마운트는 그대로라 useState 초기값이 다시 돌지 않는다.
  useEffect(() => setActive(initialTab), [initialTab]);
  // 탭 전환의 한 입구 — 탭 버튼·브리지(PDF 역점프·헤더 다음 행동)가 같이 쓴다(주소가 보이는 탭과 늘 같게).
  const select = useCallback((tab: PaperTab) => {
    setActive(tab);
    syncTabToUrl(tab);
  }, []);
  // 수정 1: 하이라이트 카운트도 라이브 미러 반영(생성·삭제 즉시). 컨텍스트 부재(SSR) 시 서버 prop 폴백.
  const live = useContext(HighlightsLiveContext);
  const liveHighlightCount = live ? live.items.length : highlightCount;

  // ── PDF→개요 역점프(H-1e 2차) ────────────────────────────────────────────────
  // PaperTabs가 개요 탭 활성 상태의 소유자이므로 revealNoteSection 브리지 슬롯을 여기서 채운다:
  // (1) 개요 탭으로 전환(다른 탭이었으면), (2) note-sec-{key}로 스크롤 + 펄스. 탭 전환 직후 개요 패널이
  // 아직 마운트 전일 수 있어 revealNoteSectionInDom이 짧게 폴링한다. 셸의 anchor-layer 밑줄 클릭이 호출.
  const bridge = useContext(ReaderBridgeContext);
  const revealCancelRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!bridge) return;
    bridge.revealNoteSection = (sectionKey: string) => {
      select("overview"); // 개요 탭이 아니면 전환(요소가 개요 패널 안에만 있으므로)
      revealCancelRef.current(); // 이전 폴링 취소(연타)
      revealCancelRef.current = revealNoteSectionInDom(sectionKey);
    };
    // 헤더 "다음 행동"의 회수 단계(정리·재검토) — 하이라이트 탭으로 전환(2026-10-20 /review 은퇴: 전엔 다른 화면으로 나갔다).
    bridge.revealHighlights = () => select("highlights");
    return () => {
      if (bridge) {
        bridge.revealNoteSection = null;
        bridge.revealHighlights = null;
      }
      revealCancelRef.current();
    };
  }, [bridge, select]);

  const tabs: { key: PaperTab; label: string }[] = [
    { key: "overview", label: "개요" },
    { key: "relations", label: "관계" },
    { key: "references", label: `참고문헌 ${referenceCount}` },
    { key: "citedBy", label: `피인용 문맥 ${citedByCount}` },
    { key: "highlights", label: `하이라이트 ${liveHighlightCount}` },
  ];

  return (
    // 페이지 여백은 앱 공통 PAGE_PAD 16(8pt 두 칸 — 옛 "1rem", 4묶음).
    <section style={{ padding: PAGE_PAD }}>
      {/* PDF→개요 역점프 섹션 펄스 CSS(자족 1회 주입) */}
      <style>{NOTE_SECTION_PULSE_CSS}</style>
      {/* 탭 열람 계수 — 보이는 탭이 2초 이상 보이면 1회(탭을 바꾸면 새 탭을 처음부터) */}
      <VisitBeacon kind="paper" id={exportData.paperId} tab={active} />
      {/* 탭 바 위 고정 헤더(문서 정체성 앵커 — 어느 탭에서도 보임) */}
      {header}

      <div
        role="tablist"
        style={{
          display: "flex",
          gap: 4,
          borderBottom: "1px solid var(--border)",
          marginBottom: 16,
        }}
      >
        {tabs.map((t) => {
          const on = t.key === active;
          return (
            <button
              key={t.key}
              role="tab"
              aria-selected={on}
              onClick={() => select(t.key)}
              style={{
                fontSize: FS[0],
                padding: "6px 14px",
                background: "none",
                border: "none",
                borderBottom: on ? "2px solid var(--accent-teal)" : "2px solid transparent",
                color: on ? "var(--text)" : "var(--muted)",
                fontWeight: on ? 600 : 400,
                cursor: "pointer",
                marginBottom: -1,
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      <div role="tabpanel">
        {active === "overview" && overview}
        {active === "relations" && relations}
        {active === "references" && references}
        {active === "citedBy" && citedBy}
        {active === "highlights" && (
          <div>
            {/* 하이라이트 탭 상단 우측: md 내보내기(맥락 이관) */}
            <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 10 }}>
              <ExportMarkdownButton {...exportData} />
            </div>
            {highlights}
          </div>
        )}
      </div>
    </section>
  );
}

// ── md 내보내기 버튼(셸 우상단에서 이관) ─────────────────────────────────────────
// 수정 1: 라이브 하이라이트 미러(HighlightsLiveContext)가 있으면 그것이 최신 진실이므로 GET 재fetch를
// 제거하고 미러를 그대로 쓴다(단일 원천 — 색·메모·발췌·페이지 모두 실시간 반영). 컨텍스트 부재(SSR·
// 독립 렌더) 시에만 초기 스냅샷으로 폴백. AI 답변은 페이지 초기 스냅샷을 쓴다(문서 레벨 GET 부재).
function ExportMarkdownButton({
  paperTitle,
  initialHighlights,
  initialAnswers,
}: {
  paperId: string;
  paperTitle: string | null;
  initialHighlights: HighlightRow[];
  initialAnswers: AnswerRow[];
}) {
  const [busy, setBusy] = useState(false);
  const live = useContext(HighlightsLiveContext);
  const answersRef = useRef<AnswerRow[]>(initialAnswers);
  answersRef.current = initialAnswers;
  // 라이브 미러가 있으면 최신 목록, 없으면 서버 초기 스냅숏(ref로 봐 콜백 안정 유지).
  const highlightsRef = useRef<HighlightRow[]>(initialHighlights);
  highlightsRef.current = live?.items ?? initialHighlights;

  const doExport = useCallback(async () => {
    setBusy(true);
    try {
      const highlights = highlightsRef.current;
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
    } finally {
      setBusy(false);
    }
  }, [paperTitle]);

  return (
    <button
      onClick={() => void doExport()}
      disabled={busy}
      title="하이라이트·메모·AI 답변을 Markdown 파일로 내보내기"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        height: 28,
        padding: "0 10px",
        fontSize: FS[0],
        borderRadius: 6,
        border: "1px solid var(--border)",
        background: "transparent",
        color: busy ? "var(--muted)" : "var(--text)",
        cursor: busy ? "default" : "pointer",
        whiteSpace: "nowrap",
      }}
    >
      <span aria-hidden>⬇</span>
      <span>{busy ? "내보내는 중…" : "내보내기 .md"}</span>
    </button>
  );
}
