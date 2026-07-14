"use client";

import { useState, type ReactNode } from "react";

const STORAGE_KEY = "paper:viewer:collapsed";

/**
 * 접이식 원문 래퍼 (D-2u Task 3).
 * 스티키 바("원문" + 접기/펼치기 토글) + 뷰어 본문(85vh, 내부 스크롤).
 *
 * 접힘은 언마운트가 아니라 display:none 이다 — ViewerShell 은 하이라이트 상태(items·
 * selectedId), PDF.js 로딩·렌더 상태, AI 답변 초안을 로컬 state 로만 들고 있어
 * 언마운트하면 전부 소실된다. 화면에서만 감추고 트리는 유지한다.
 *
 * localStorage 전역 1키(paper:viewer:collapsed). strict-mode 안전:
 * 읽기는 useState 초기화자에서 1회(effect 아님), 쓰기는 토글 핸들러에서만.
 */
export default function CollapsibleViewer({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof window === "undefined") return false; // 기본 펼침
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  });

  function toggle() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      } catch {
        // 프라이빗 모드 등 — 세션 내 토글만 유지
      }
      return next;
    });
  }

  return (
    <section>
      <div
        style={{
          position: "sticky",
          top: 0,
          zIndex: 5,
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "0.4rem 1rem",
          background: "var(--surface)",
          borderBottom: "1px solid var(--border)",
        }}
      >
        <strong style={{ fontSize: 13, color: "var(--text)" }}>원문</strong>
        <button
          onClick={toggle}
          aria-expanded={!collapsed}
          style={{
            marginLeft: "auto",
            fontSize: 12,
            padding: "2px 10px",
            borderRadius: 6,
            border: "1px solid var(--border)",
            background: "none",
            color: "var(--link)",
            cursor: "pointer",
          }}
        >
          {collapsed ? "펼치기 ▾" : "접기 ▴"}
        </button>
      </div>
      {/* 접힘 = display:none. 언마운트하면 ViewerShell 로컬 state(하이라이트·PDF 로딩)가
          날아가므로 트리는 살려두고 시각만 감춘다. */}
      <div
        style={{
          display: collapsed ? "none" : "flex",
          height: "85vh",
          minHeight: 0,
        }}
      >
        {children}
      </div>
    </section>
  );
}
