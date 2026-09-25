"use client";

// 서재 행 지도 상태 컨트롤(F-1 §6.6). Link 안이라 클릭 네비게이션을 막는다(e.preventDefault).
//   active↔shelved: "지도 표시" 토글(체크). pending_entry: "입장 대기" 뱃지 + [입장] 버튼(도착 카드와 같은 딥링크).
//   셸빙/복원은 지도 렌더에만 영향(DB·서재·허브·렌즈 무영향 — 통계도 무영향, 단 지도 도넛 areaCounts는
//   active 기준이다(G-1)) — 여기선 mapStatus만 전환 후 refresh.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { currentPathWithQuery, withFrom } from "./nav-back";

type MapStatus = "pending_entry" | "active" | "shelved";

export default function LibraryMapStatus({ paperId, status }: { paperId: string; status: MapStatus }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function setStatus(next: MapStatus, navigateArrive = false) {
    setBusy(true);
    try {
      const res = await fetch(`/api/papers/${paperId}/map-status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      if (res.ok && navigateArrive) {
        router.push(withFrom(`/graph?focus=${paperId}&arrive=1`, currentPathWithQuery("/library"))); // audit A90: 서재 필터로 복귀
        return;
      }
    } finally {
      if (!navigateArrive) {
        setBusy(false);
        router.refresh();
      }
    }
  }

  const stop = (e: React.MouseEvent) => e.preventDefault();

  if (status === "pending_entry") {
    return (
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flex: "0 0 auto" }} onClick={stop}>
        <span style={{ fontSize: 11, color: "var(--accent-gold)", border: "1px solid #6a5a2a", borderRadius: 8, padding: "0 6px" }}>
          입장 대기
        </span>
        <button
          onClick={(e) => { e.preventDefault(); if (!busy) setStatus("active", true); }}
          disabled={busy}
          style={{ fontSize: 11, padding: "1px 8px", borderRadius: 5, border: "1px solid var(--ok-border)", background: "var(--ok-bg)", color: "var(--ok)", cursor: busy ? "not-allowed" : "pointer", whiteSpace: "nowrap" }}
        >
          {busy ? "입장 중…" : "입장"}
        </button>
      </span>
    );
  }

  // active·shelved: "지도 표시" 토글.
  const shown = status === "active";
  return (
    <button
      onClick={(e) => { e.preventDefault(); if (!busy) setStatus(shown ? "shelved" : "active"); }}
      disabled={busy}
      title={shown ? "지도에서 내리기(렌더만 제외 — 서재·데이터 무영향)" : "지도에 다시 표시"}
      style={{
        flex: "0 0 auto", fontSize: 11, padding: "1px 8px", borderRadius: 5,
        border: `1px solid ${shown ? "var(--border)" : "#3a4a6a"}`,
        background: "none",
        color: shown ? "var(--muted)" : "var(--link)",
        cursor: busy ? "not-allowed" : "pointer", whiteSpace: "nowrap",
      }}
    >
      {busy ? "…" : shown ? "지도 표시 ✓" : "지도 표시"}
    </button>
  );
}
