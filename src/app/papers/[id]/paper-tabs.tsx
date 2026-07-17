"use client";

import { useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { exportMarkdown } from "@/viewer/export-md";
import type { HighlightRow, AnswerRow } from "./annotation-layer";
import { HighlightsLiveContext } from "./reader-shell";

type TabKey = "overview" | "relations" | "references" | "citedBy" | "highlights";

/**
 * 정보 탭 바 (D-2u Task 3): 개요 | 참고문헌 N | 하이라이트 N.
 *
 * 내용은 서버(page.tsx)에서 조립해 prop 으로 주입한다 — 이 컴포넌트는 선택 상태만 소유.
 * 활성 탭은 하단 2px teal 보더로 표시.
 *
 * D-2r 후속(재구성):
 *  - header: 탭 바 "위" 고정 영역으로 승격된 문서 헤더(제목·저자·연도·venue·org·계량). 어느 탭에서도
 *    보인다. 기존엔 개요 탭 안에 있었으나(스크롤·탭 전환 시 사라짐), 문서 정체성 앵커라 상시 노출한다.
 *  - md 내보내기 버튼을 하이라이트 탭 상단 우측으로 이관(맥락이 그곳 — 셸 우상단에서 제거).
 *
 * 개요 탭은 D-2c 위키 뷰의 예약석이다. 위키 뷰가 붙으면 overview prop 을 위키 렌더로 교체한다.
 */
export default function PaperTabs({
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
  const [active, setActive] = useState<TabKey>("overview");
  // 수정 1: 하이라이트 카운트도 라이브 미러 반영(생성·삭제 즉시). 컨텍스트 부재(SSR) 시 서버 prop 폴백.
  const live = useContext(HighlightsLiveContext);
  const liveHighlightCount = live ? live.items.length : highlightCount;

  const tabs: { key: TabKey; label: string }[] = [
    { key: "overview", label: "개요" },
    { key: "relations", label: "관계" },
    { key: "references", label: `참고문헌 ${referenceCount}` },
    { key: "citedBy", label: `피인용 문맥 ${citedByCount}` },
    { key: "highlights", label: `하이라이트 ${liveHighlightCount}` },
  ];

  return (
    <section style={{ padding: "1rem" }}>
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
              onClick={() => setActive(t.key)}
              style={{
                fontSize: 14,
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
        fontSize: 12,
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
