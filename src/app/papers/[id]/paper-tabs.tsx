"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import { exportMarkdown } from "@/viewer/export-md";
import type { HighlightRow, AnswerRow } from "./annotation-layer";

type TabKey = "overview" | "references" | "highlights";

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
  highlightCount,
  header,
  overview,
  references,
  highlights,
  exportData,
}: {
  referenceCount: number;
  highlightCount: number;
  // 탭 바 위 고정 헤더(제목·저자·계량 등) — 어느 탭에서도 보인다.
  header: ReactNode;
  overview: ReactNode;
  references: ReactNode;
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

  const tabs: { key: TabKey; label: string }[] = [
    { key: "overview", label: "개요" },
    { key: "references", label: `참고문헌 ${referenceCount}` },
    { key: "highlights", label: `하이라이트 ${highlightCount}` },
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
        {active === "references" && references}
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
// 내보내기 시점에 GET /highlights로 최신 하이라이트(색·메모·발췌·페이지)를 다시 받아 서버 진실을
// 반영한다. AI 답변은 페이지 초기 스냅샷을 쓴다(문서 레벨 GET이 없고, 답변은 세션 중 드물게 변함).
function ExportMarkdownButton({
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
  const [busy, setBusy] = useState(false);
  const answersRef = useRef<AnswerRow[]>(initialAnswers);
  answersRef.current = initialAnswers;

  const doExport = useCallback(async () => {
    setBusy(true);
    try {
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
        // 네트워크 실패 시 초기 스냅샷으로 폴백(내보내기는 부가 기능 — 최선의 데이터로 진행).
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
    } finally {
      setBusy(false);
    }
  }, [paperId, paperTitle, initialHighlights]);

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
