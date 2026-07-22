"use client";

// 질문: "뭘 기억해야 하지?" · 근거: Readwise Daily Review 검증 패턴 — 최상단 우 (스펙 §6).
// /api/home이 날짜 시드 순환으로 하이라이트 3개를 준다(같은 날 같은 3개) — 클릭 시 허브(원위치)로 딥링크.

import Link from "next/link";
import type { HomeHighlight } from "./home-data";
// M1: 리더 실색 공유 — annotation-layer HIGHLIGHT_COLOR_CSS를 직접 import(하드코드 4색 제거).
import { HIGHLIGHT_COLOR_CSS } from "@/app/papers/[id]/annotation-layer";
import { withFrom } from "@/app/nav-back";

export default function RevisitCard({ highlights }: { highlights: HomeHighlight[] }) {
  return (
    <section
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: "0.8rem 0.9rem",
        minHeight: 92,
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div style={{ fontSize: 11, color: "var(--muted)", letterSpacing: 0.3 }}>오늘의 재방문</div>
      {highlights.length === 0 ? (
        <div style={{ fontSize: 13, color: "var(--muted)" }}>
          원문에서 문구를 드래그해 하이라이트를 만들면 여기서 매일 돌아옵니다.
        </div>
      ) : (
        <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8 }}>
          {highlights.map((h) => (
            <li key={h.highlightId}>
              {/* 딥링크: 허브 + 하이라이트 앵커(#hl-…) — 원위치 복원(포워드 호환 앵커). */}
              <Link
                href={withFrom(`/papers/${h.paperId}#hl-${h.highlightId}`, "/")}
                style={{ textDecoration: "none", color: "inherit", display: "flex", gap: 8, alignItems: "flex-start" }}
              >
                <span
                  aria-hidden
                  style={{
                    flex: "0 0 auto",
                    width: 9,
                    height: 9,
                    borderRadius: "50%",
                    marginTop: 5,
                    background: HIGHLIGHT_COLOR_CSS[h.color as keyof typeof HIGHLIGHT_COLOR_CSS] ?? HIGHLIGHT_COLOR_CSS.yellow,
                  }}
                />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ fontSize: 13, color: "var(--text)", lineHeight: 1.4, display: "block" }}>
                    {h.selectedText.length > 120 ? `${h.selectedText.slice(0, 120)}…` : h.selectedText}
                  </span>
                  <span style={{ fontSize: 11, color: "var(--muted)" }}>
                    {h.paperTitle} · p.{h.page}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
