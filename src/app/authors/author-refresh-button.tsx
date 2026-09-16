"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { cancelAuthorRefresh, requestAuthorRefresh } from "@/app/authors/author-client";
import { AMBIGUOUS_BLOCKED_TEXT, RUNNER_TIMING_NOTE, type AuthorRefreshState } from "@/app/authors/author-refresh-state";

// 프로필 갱신 블록(저자 스펙 §7·§9 ⑤) — F-2 플래그 관례: 웹은 DB 플래그(profile_refresh_requested_at)와
// runNowRequested만 세우고 CLI 러너(60분 틱)가 읽어 처리한다. "즉시"는 없다 — 문구가 정직하게 말한다.
// 상태 판정은 서버(page.tsx → authorRefreshState 순수 함수)가 하고 이 컴포넌트는 표시·버튼만 — 상태기 테스트와
// 렌더 테스트가 각각 닫힌다. 성공 시 router.refresh()(section-editor.tsx 관례 — force-dynamic 재조회로
// 상태기가 requested로 넘어간다).

export function AuthorRefreshButton(props: { authorId: string; state: AuthorRefreshState; lockedSectionCount: number }) {
  const { authorId, state, lockedSectionCount } = props;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function request() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const r = await requestAuthorRefresh(authorId);
    setBusy(false);
    if (!r.ok) { setMsg(r.error); return; }
    setMsg(r.data.warning ?? `요청했습니다 — ${RUNNER_TIMING_NOTE}`);
    router.refresh();
  }

  async function cancel() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const r = await cancelAuthorRefresh(authorId);
    setBusy(false);
    if (!r.ok) { setMsg(r.error); return; }
    setMsg("요청을 취소했습니다.");
    router.refresh();
  }

  const showRequest = state.state === "idle" ? state.canRequest : state.state === "done" || state.state === "failed";
  const btn: React.CSSProperties = {
    fontSize: 12, padding: "0.25rem 0.8rem", borderRadius: 6, border: "1px solid var(--accent-teal)",
    background: "var(--surface)", color: "var(--accent-teal)", cursor: busy ? "default" : "pointer", fontWeight: 600,
  };
  const btnMuted: React.CSSProperties = { ...btn, border: "1px solid var(--border)", color: "var(--muted)", fontWeight: 400 };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, maxWidth: 760 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span data-refresh-state={state.state} style={{ fontSize: 13, color: "var(--text)" }}>{state.text}</span>
        {state.state === "requested" && state.warning && (
          <span style={{ fontSize: 12, color: "var(--accent-gold)" }}>{state.warning}</span>
        )}
        {showRequest && (
          <button onClick={request} disabled={busy} title={RUNNER_TIMING_NOTE} style={btn}>
            {state.state === "failed" ? "다시 요청" : "프로필 갱신 요청"}
          </button>
        )}
        {state.state === "requested" && (
          <button onClick={cancel} disabled={busy} style={btnMuted}>요청 취소</button>
        )}
        {/* idle·요청 불가는 두 갈래다(상태기): ① 최초 검증 전 ② ambiguous 차단. 이 안내문은 ①의 말이고,
            ②는 state.text가 이미 탈출구(S2 id 지정·재검증)를 말하므로 덧붙이면 서로 다른 말이 겹친다. */}
        {state.state === "idle" && !state.canRequest && state.text !== AMBIGUOUS_BLOCKED_TEXT && (
          <span style={{ fontSize: 12, color: "var(--muted)" }}>검증기가 정체성을 확인한 뒤 갱신할 수 있습니다</span>
        )}
      </div>
      {/* 결정 8: 잠긴 절은 버튼을 막지 않고 갱신에서 자동 스킵(applySectionProposals skippedLocked) — links·소속은 갱신. */}
      {lockedSectionCount > 0 && (
        <span style={{ fontSize: 12, color: "var(--muted)" }}>잠긴 절 {lockedSectionCount}개는 갱신되지 않습니다(links·소속은 갱신)</span>
      )}
      <span style={{ fontSize: 11, color: "var(--muted)" }}>
        {RUNNER_TIMING_NOTE}. 즉시 원하면 <code>npm run notes:run -- --pass v --verify-limit 1</code>
      </span>
      {msg && <span style={{ fontSize: 12, color: "var(--muted)" }}>{msg}</span>}
    </div>
  );
}
