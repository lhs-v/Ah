"use client";

// 관측 일지(Log) — 장면형 홈의 하단 텍스트 행 2~5줄(G-3 G). 박스·테두리 없음.
//   행: 다음 읽기 1편(근거 포함, 구 NextReadCard 흡수) · 회고 1건(구 RevisitBlock 흡수) ·
//       소식 N건(→ /status) · 분류 제안 N건(→ /inbox). **없는 항목 행은 렌더하지 않는다.**
//   다음 읽기는 reading-store(localStorage) 필터가 필요해 클라 — mounted 가드로 하이드레이션 안정.
//   전 행 부재 시 섹션 자체를 그리지 않는다(빈 제목 금지).

import { useEffect, useState } from "react";
import Link from "next/link";
import { loadProgress } from "@/viewer/reading-store";
import { withFrom } from "@/app/nav-back";
import { formatWorld } from "@/app/ui";

// 클라 안전 형태(서버 insights/next-read.ts NextReadItem의 부분집합 — DB 모듈 번들 격리, 기존 관례).
export type LogNextRead = {
  paperId: string;
  title: string;
  internalCitations: number;
  worldCitations: number;
};
// home-data HomeHighlight의 부분집합(색은 일지에선 미사용 — 텍스트 행 문법).
export type LogRevisit = {
  highlightId: string;
  paperId: string;
  paperTitle: string;
  selectedText: string;
  page: number;
};

const LABEL: React.CSSProperties = {
  fontSize: 11,
  textTransform: "uppercase",
  letterSpacing: 0.8,
  color: "var(--muted)",
};
const PREFIX: React.CSSProperties = { flex: "0 0 auto", fontSize: 12, color: "var(--muted)" };

export default function ObservationLog({
  nextRead,
  revisit,
  newsCount,
  classifyCount,
}: {
  nextRead: LogNextRead[];
  revisit: LogRevisit | null;
  newsCount: number;
  classifyCount: number;
}) {
  const [mounted, setMounted] = useState(false);
  const [next, setNext] = useState<LogNextRead | null>(null);
  useEffect(() => {
    setMounted(true);
    // 다음 읽기 = 순수 미착수 1편(읽기 기록 있으면 제외 — 진행 중은 읽기 큐 몫, 구 NextReadCard 계약).
    setNext(nextRead.find((c) => loadProgress(c.paperId) === null) ?? null);
  }, [nextRead]);

  const rows: React.ReactNode[] = [];

  if (mounted && next) {
    rows.push(
      <div key="next" style={{ display: "flex", alignItems: "baseline", gap: 8, minWidth: 0 }}>
        <span style={PREFIX}>다음 읽기</span>
        <Link
          href={withFrom(`/papers/${next.paperId}`, "/")}
          title={next.title}
          style={{
            fontSize: 13,
            color: "var(--text)",
            textDecoration: "none",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            minWidth: 0,
          }}
        >
          {next.title}
        </Link>
        {/* 근거(블랙박스 금지 — 구 NextReadCard 문구 유지) */}
        <span style={{ flex: "0 0 auto", fontSize: 12, color: "var(--muted)" }}>
          서재 인용 {next.internalCitations} · 세계 {formatWorld(next.worldCitations)} →
        </span>
      </div>,
    );
  }

  if (revisit) {
    rows.push(
      <div key="revisit" style={{ display: "flex", alignItems: "baseline", gap: 8, minWidth: 0 }}>
        <span style={PREFIX}>회고</span>
        <Link
          href={withFrom(`/papers/${revisit.paperId}#hl-${revisit.highlightId}`, "/")}
          style={{ fontSize: 13, color: "var(--text)", textDecoration: "none", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
          title={revisit.selectedText}
        >
          “{revisit.selectedText.length > 90 ? `${revisit.selectedText.slice(0, 90)}…` : revisit.selectedText}”
        </Link>
        <span style={{ flex: "0 0 auto", fontSize: 12, color: "var(--muted)" }}>
          {revisit.paperTitle.length > 28 ? `${revisit.paperTitle.slice(0, 28)}…` : revisit.paperTitle} · p.{revisit.page} →
        </span>
      </div>,
    );
  }

  if (newsCount > 0) {
    rows.push(
      <div key="news" style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <span style={PREFIX}>소식</span>
        <Link href={withFrom("/status", "/")} style={{ fontSize: 13, color: "var(--text)", textDecoration: "none" }}>
          최근 2주 변경 소식 {newsCount}건 →
        </Link>
      </div>,
    );
  }

  if (classifyCount > 0) {
    rows.push(
      <div key="classify" style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <span style={PREFIX}>분류 제안</span>
        <Link href={withFrom("/inbox", "/")} style={{ fontSize: 13, color: "var(--text)", textDecoration: "none" }}>
          대기 {classifyCount}건 →
        </Link>
      </div>,
    );
  }

  if (rows.length === 0) return null;

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={LABEL}>관측 일지(Log)</div>
      {rows}
    </section>
  );
}
