"use client";

import { useState, type ReactNode } from "react";
import { FS } from "@/app/home/home-scale";

const STORAGE_KEY = "paper:viewer:collapsed";

export { STORAGE_KEY as VIEWER_COLLAPSED_KEY };

/**
 * 접이식 원문 래퍼 (D-2u Task 3 · D-2r Task 4 controlled · 사용자 피드백 분할 레이아웃).
 *
 * 분할 좌측 컬럼 안에서 세로로 꽉 차는 원문 패널이다:
 *  - 펼침: 얇은 상단 바("원문" + 접기 토글) + 뷰어 본문(flex:1, 컬럼 높이를 채우고 내부 스크롤).
 *  - 접힘: 본문은 감추고(display:none — 상태 보존), 폭 34의 얇은 세로 스트립(펼치기 버튼)만 남긴다.
 *    상위 분할이 접힘 시 좌 컬럼을 이 스트립 폭으로 줄이고 우측 탭이 전폭을 갖는다.
 *
 * 접힘은 언마운트가 아니라 display:none 이다 — 리더/하이라이트 레이어가 렌더 상태·선택·AI
 * 답변 초안을 로컬 state 로만 들고 있어 언마운트하면 소실된다. 화면에서만 감추고 트리는 유지.
 *
 * 모드:
 *  - uncontrolled(기본): localStorage 전역 1키(paper:viewer:collapsed)로 접힘 자기 소유.
 *  - controlled(collapsed 지정): 상위(ReaderSplit)가 접힘을 소유한다 — 분할 컬럼 폭과 함께
 *    제어해야 하고, 하이라이트 탭 클릭 시 "펼침 + 스크롤"도 상위가 처리하므로 상태를 끌어올린다.
 *    onToggle로 사용자 토글을 상위에 위임하고, 저장은 상위가 담당.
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

  // 접힘: 폭 34의 세로 스트립(펼치기 버튼)만. 상위 분할이 좌 컬럼을 이 폭으로 줄인다.
  if (collapsed) {
    return (
      <section style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
        <button
          onClick={toggle}
          aria-expanded={false}
          title="원문 펼치기"
          style={{
            width: 34,
            flex: "0 0 auto",
            writingMode: "vertical-rl",
            padding: "10px 0",
            background: "var(--surface)",
            border: "none",
            borderBottom: "1px solid var(--border)",
            color: "var(--link)",
            cursor: "pointer",
            fontSize: FS[0],
            letterSpacing: 2,
          }}
        >
          원문 ▸
        </button>
        {/* 접힘에도 트리는 살려둔다(리더/하이라이트 로컬 state 보존) — display:none으로 시각만 감춘다. */}
        <div style={{ display: "none" }}>{children}</div>
      </section>
    );
  }

  // 펼침: 얇은 상단 바 + 본문(flex:1 — 분할 좌 컬럼의 고정 높이를 채우고 내부 스크롤).
  return (
    <section style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div
        style={{
          flex: "0 0 auto",
          zIndex: 5,
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "0.4rem 1rem",
          background: "var(--surface)",
          borderBottom: "1px solid var(--border)",
        }}
      >
        <strong style={{ fontSize: FS[0], color: "var(--text)" }}>원문</strong>
        <button
          onClick={toggle}
          aria-expanded={true}
          style={{
            marginLeft: "auto",
            fontSize: FS[0],
            padding: "2px 10px",
            borderRadius: 6,
            border: "1px solid var(--border)",
            background: "none",
            color: "var(--link)",
            cursor: "pointer",
          }}
        >
          접기 ◂
        </button>
      </div>
      <div
        style={{
          display: "flex",
          flex: 1,
          minHeight: 0,
        }}
      >
        {children}
      </div>
    </section>
  );
}
