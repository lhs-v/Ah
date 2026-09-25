"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { anchorAdd, anchorErrorText, anchorRemove, anchorToggleView, type AnchorToggleProps } from "@/app/anchor-ui";
import { withFrom } from "@/app/nav-back";

export type { AnchorToggleProps } from "@/app/anchor-ui";

// 엔티티 페이지 앵커 토글(앵커 묶음 A6 · 스펙 §3) — 상태는 서버(page → anchorToggleProps)가 계산하고 이 컴포넌트는
// 표시·버튼만 한다(entity-refresh-button.tsx 관례). 성공 시 router.refresh() — 페이지가 force-dynamic이라 listAnchors를
// 다시 읽어 버튼이 반대 상태로 선다. import는 순수 모듈(anchor-ui → vocab·api-call)뿐이다(클라 번들 규율).
// full 안내의 /graph는 <a>(하드 네비) — 지도는 캔버스 페이지라 concept-header의 "지도에서" 링크와 같은 문법.
export function AnchorToggle(props: AnchorToggleProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const view = anchorToggleView(props);

  async function toggle() {
    if (busy || view.disabled) return;
    setBusy(true);
    setMsg(null);
    const r = props.anchorId != null ? await anchorRemove(props.anchorId) : await anchorAdd(props.kind, props.entityId);
    setBusy(false);
    if (!r.ok) { setMsg(anchorErrorText(r.error)); return; }
    router.refresh();
  }

  const btn: React.CSSProperties = {
    fontSize: 12, padding: "0.25rem 0.8rem", borderRadius: 999,
    border: `1px solid ${view.action === "remove" ? "var(--border)" : "var(--accent-teal)"}`,
    background: "var(--surface)", color: view.action === "remove" ? "var(--muted)" : "var(--accent-teal)",
    cursor: busy || view.disabled ? "default" : "pointer", opacity: view.disabled ? 0.5 : 1,
  };
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <button onClick={toggle} disabled={busy || view.disabled} data-anchor-action={view.action} style={btn}>{view.label}</button>
      {view.hint && (
        <span style={{ fontSize: 12, color: "var(--muted)" }}>
          {view.hint} · <a href={props.from ? withFrom("/graph", props.from) : "/graph"} style={{ color: "var(--link)", textDecoration: "none" }}>지도 범례 열기 →</a>
        </span>
      )}
      {msg && <span style={{ fontSize: 12, color: "var(--accent-gold)" }}>{msg}</span>}
    </span>
  );
}
