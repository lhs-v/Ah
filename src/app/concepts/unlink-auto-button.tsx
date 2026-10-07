"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiCall } from "@/app/api-call";
import { FS_BADGE } from "@/app/home/home-scale";

// 사용 타임라인의 [자동 링크 빼기](§5 — 구 /inbox 정리 카드의 [해제]가 여기로 이사). source='note_auto'
// 행만 대상이라 버튼도 그 행에만 선다(사람 승인·재수확 링크를 지우면 사람이 안 본 것을 지우는 셈 —
// note-channels.ts unlinkAuto 도크와 같은 판단).
export function UnlinkAutoButton(props: { methodId: string; paperId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function run() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const r = await apiCall<{ ok: true }>(`/api/concepts/${props.methodId}/unlink`, "POST", { paperId: props.paperId });
    setBusy(false);
    if (!r.ok) { setMsg(r.error); return; }
    router.refresh();
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <button
        onClick={run}
        disabled={busy}
        style={{
          fontSize: FS_BADGE, padding: "0.15rem 0.6rem", borderRadius: 6, border: "1px solid var(--border)",
          background: "var(--surface)", color: "var(--muted)", cursor: busy ? "default" : "pointer",
        }}
      >
        자동 링크 빼기
      </button>
      {msg && <span style={{ fontSize: FS_BADGE, color: "var(--accent-gold)" }}>{msg}</span>}
    </span>
  );
}
