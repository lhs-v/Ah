"use client";

// ⌘K 진입 힌트(G-2c §4) — 새 검색 UI가 아니라 기존 커맨드 팔레트 트리거 재사용.
//   nav의 "palette:open" 커스텀 이벤트와 같은 문법(느슨한 결합) — 홈 상단 1줄.

export default function SearchHint() {
  return (
    <button
      onClick={() => window.dispatchEvent(new CustomEvent("palette:open"))}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: "0.45rem 0.9rem",
        cursor: "pointer",
        color: "var(--muted)",
        fontSize: 13,
        textAlign: "left",
      }}
    >
      <span style={{ flex: 1 }}>논문·분야·페이지로 바로 이동…</span>
      <kbd
        style={{
          fontSize: 11,
          border: "1px solid var(--border)",
          borderRadius: 4,
          padding: "0 6px",
          color: "var(--muted)",
          background: "none",
          fontFamily: "inherit",
        }}
      >
        ⌘K
      </kbd>
    </button>
  );
}
