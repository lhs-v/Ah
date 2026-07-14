"use client";

import { useState, type ReactNode } from "react";

const STORAGE_KEY = "paper:viewer:collapsed";

export { STORAGE_KEY as VIEWER_COLLAPSED_KEY };

/**
 * 접이식 원문 래퍼 (D-2u Task 3 · D-2r Task 4에서 controlled 지원 추가).
 * 스티키 바("원문" + 접기/펼치기 토글) + 뷰어 본문(85vh, 내부 스크롤).
 *
 * 접힘은 언마운트가 아니라 display:none 이다 — 리더/하이라이트 레이어가 렌더 상태·선택·AI
 * 답변 초안을 로컬 state 로만 들고 있어 언마운트하면 소실된다. 화면에서만 감추고 트리는 유지.
 *
 * 모드:
 *  - uncontrolled(기본): localStorage 전역 1키(paper:viewer:collapsed)로 접힘 자기 소유.
 *  - controlled(collapsed 지정): 상위(reader-shell)가 접힘을 소유한다 — 하이라이트 탭 클릭 시
 *    "펼침 + 스크롤"을 상위가 함께 처리해야 하므로 상태를 끌어올린다(Task 4 인계). onToggle로
 *    사용자 토글을 상위에 위임하고, 저장은 상위가 담당.
 *
 * strict-mode 안전: uncontrolled 읽기는 useState 초기화자에서 1회(effect 아님).
 */
export default function CollapsibleViewer({
  children,
  collapsed: controlledCollapsed,
  onToggle,
}: {
  children: ReactNode;
  collapsed?: boolean;
  onToggle?: () => void;
}) {
  const isControlled = controlledCollapsed !== undefined;
  const [uncontrolled, setUncontrolled] = useState<boolean>(() => {
    if (typeof window === "undefined") return false; // 기본 펼침
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  });
  const collapsed = isControlled ? controlledCollapsed! : uncontrolled;

  function toggle() {
    if (isControlled) {
      onToggle?.();
      return;
    }
    setUncontrolled((prev) => {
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
      {/* 접힘 = display:none. 언마운트하면 리더/하이라이트 로컬 state가 날아가므로 트리는 살려두고 시각만 감춘다. */}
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
