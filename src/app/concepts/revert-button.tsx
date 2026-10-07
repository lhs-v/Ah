"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiCall } from "@/app/api-call";
import { FS_BADGE } from "@/app/home/home-scale";

// 개념 변경 이력의 [되돌리기](§3.3) — 성공하면 router.refresh()로 서버 컴포넌트를 다시 읽는다
// (entity-refresh-button.tsx 관례). 경로의 id는 **보고 있는 개념**의 id다: 병합 원장 행의 method_id는
// 흡수된 from이고 그 페이지는 리다이렉트로 사라진다. T6 라우트는 그 사정을 알고 경로 id를
// `row.methodId` **또는** `row.after.to`로 받아 준다(D-T9-2 · 코디네이터 R7/R20) — 병합은 둘째 가지로,
// 개명·분리·폐기는 첫째 가지로 통과한다. 그래서 여기서 보내는 id는 언제나 detail.methodId 하나다.
export function RevertButton(props: { methodId: string; revisionId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function run() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const r = await apiCall<{ ok: true }>(`/api/concepts/${props.methodId}/revert`, "POST", { revisionId: props.revisionId });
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
        되돌리기
      </button>
      {msg && <span style={{ fontSize: FS_BADGE, color: "var(--accent-gold)" }}>{msg}</span>}
    </span>
  );
}
