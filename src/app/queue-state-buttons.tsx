"use client";

// 읽기 큐 상태 버튼(G-2c §4) — 홈 큐 행·서재 행이 공유(같은 PATCH API, 파편화 금지).
//   [주력] 토글(pinned↔null)·[나중에] 토글(later↔null). 현재 상태 버튼을 다시 누르면 해제.
//   Link 내부에서도 쓰이므로 클릭 전파를 막는다(LibraryMapStatus와 같은 문법).

import { useState } from "react";
import { useRouter } from "next/navigation";
import { t } from "./terms";

export type QueueState = "later" | "pinned" | null;

export default function QueueStateButtons({ paperId, state }: { paperId: string; state: QueueState }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function set(next: QueueState) {
    setBusy(true);
    try {
      await fetch(`/api/papers/${paperId}/queue-state`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ state: next }),
      });
    } finally {
      setBusy(false);
      router.refresh();
    }
  }

  const btn = (label: string, target: "pinned" | "later", title: string) => {
    const on = state === target;
    return (
      <button
        onClick={(e) => {
          e.preventDefault();
          if (!busy) set(on ? null : target);
        }}
        disabled={busy}
        title={on ? `${title} 해제` : title}
        style={{
          flex: "0 0 auto",
          fontSize: 11,
          padding: "1px 8px",
          borderRadius: 5,
          border: `1px solid ${on ? "var(--accent-gold)" : "var(--border)"}`,
          background: "none",
          color: on ? "var(--accent-gold)" : "var(--muted)",
          cursor: busy ? "not-allowed" : "pointer",
          whiteSpace: "nowrap",
        }}
      >
        {on ? `${label} ✓` : label}
      </button>
    );
  };

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, flex: "0 0 auto" }} onClick={(e) => e.preventDefault()}>
      {/* G-3 용어: 버튼 라벨=t(영어 Base, terms.ts) — 툴팁(안내문)은 한국어 유지. */}
      {btn(t("queuePinned"), "pinned", "읽기 큐 주력(Pinned)으로 고정")}
      {btn(t("queueLater"), "later", "읽기 큐 나중에(Later)로 보내기")}
    </span>
  );
}
