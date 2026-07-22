"use client";

// 오늘의 회고(구 "오늘의 재방문" 카드 → G-2c에서 2차 행 블록으로 강등 — 1차 화면 확장 금지).
//   Daily Review식: 과거 하이라이트 1건을 날짜 시드로 결정적 선택(home-data가 서버에서 선정),
//   인용문 + 논문 링크(하이라이트 앵커 딥링크). 섹션 껍데기 없음 — SecondaryRow 그리드 셀.

import Link from "next/link";
import type { HomeHighlight } from "./home-data";
// M1: 리더 실색 공유 — annotation-layer HIGHLIGHT_COLOR_CSS를 직접 import(하드코드 4색 제거).
import { HIGHLIGHT_COLOR_CSS } from "@/app/papers/[id]/annotation-layer";
import { withFrom } from "@/app/nav-back";

export default function RevisitBlock({ highlights }: { highlights: HomeHighlight[] }) {
  const h = highlights[0];
  return (
    <div>
      <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6 }}>오늘의 회고</div>
      {!h ? (
        <div style={{ fontSize: 12, color: "var(--muted)" }}>
          원문에서 문구를 드래그해 하이라이트를 만들면 여기서 매일 돌아옵니다.
        </div>
      ) : (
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
      )}
    </div>
  );
}
