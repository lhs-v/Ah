"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { cancelEntityRefresh, requestEntityRefresh } from "@/app/entity-refresh-client";
// 깊이 읽기(2026-10-07 통일 2묶음): 이 블록의 폭은 그 아래 "달라진 것" 문단과 나란히 서는 값이라 글 열 640(옛 760)을 따른다.
import { FS, FS_BADGE, READ_MEASURE_W } from "@/app/home/home-scale";
import {
  NO_PROFILE_PENDING_TEXT, PLAIN_PAUSED_WARNING, PLAIN_TIMING_NOTE, PROVIDER_PAUSED_WARNING, REFRESH_PENDING_HINT, RUNNER_TIMING_NOTE,
  type EntityRefreshState, type RefreshKind,
} from "@/app/entity-refresh-state";

// 프로필 갱신 블록(저자 §7·§9 ⑤ · 기관 §8) — F-2 플래그 관례: 웹은 DB 플래그와 잡 수동 요청(verify.<kind>)만 세우고
// 상주 러너가 다음 단위로 처리한다(웹은 LLM을 안 부른다) — 문구가 그 시점을 정직하게 말한다. 상태 판정은 서버(page → 순수
// 상태기)가 하고 이 컴포넌트는 표시·버튼만. 성공 시 router.refresh()(section-editor.tsx 관례).
// kind 매개변수화(기관 T6): 저자 래퍼는 AuthorRefreshButton으로 남고 렌더 출력은 **바이트 동일**이다
// (tests/home/author-refresh-button-render.test.tsx 무변이 그 증명 — EntityLinkCards 승격과 같은 조건).

// plain(기관 페이지 `▸ 관리` — 기관 스펙 §17.1 규칙 3): 시점 안내·한도 경고를 쉬운 말로(러너·잡·LLM 없이). 없으면 지금 그대로(저자 페이지).
export function EntityRefreshButton(props: { kind: RefreshKind; entityId: string; state: EntityRefreshState; lockedSectionCount: number; plain?: boolean }) {
  const { kind, entityId, state, lockedSectionCount, plain } = props;
  const timing = plain ? PLAIN_TIMING_NOTE : RUNNER_TIMING_NOTE;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function request() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const r = await requestEntityRefresh(kind, entityId);
    setBusy(false);
    if (!r.ok) { setMsg(r.error); return; }
    setMsg((plain && r.data.warning === PROVIDER_PAUSED_WARNING ? PLAIN_PAUSED_WARNING : r.data.warning) ?? `요청했습니다 — ${timing}`);
    router.refresh();
  }

  async function cancel() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const r = await cancelEntityRefresh(kind, entityId);
    setBusy(false);
    if (!r.ok) { setMsg(r.error); return; }
    setMsg("요청을 취소했습니다.");
    router.refresh();
  }

  const showRequest = state.state === "idle" ? state.canRequest : state.state === "done" || state.state === "failed";
  const btn: React.CSSProperties = {
    fontSize: FS[0], padding: "0.25rem 0.8rem", borderRadius: 6, border: "1px solid var(--accent-teal)",
    background: "var(--surface)", color: "var(--accent-teal)", cursor: busy ? "default" : "pointer", fontWeight: 600,
  };
  const btnMuted: React.CSSProperties = { ...btn, border: "1px solid var(--border)", color: "var(--muted)", fontWeight: 400 };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, maxWidth: READ_MEASURE_W }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span data-refresh-state={state.state} style={{ fontSize: FS[0], color: "var(--text)" }}>{state.text}</span>
        {state.state === "requested" && state.warning && (
          <span style={{ fontSize: FS[0], color: "var(--accent-gold)" }}>{plain && state.warning === PROVIDER_PAUSED_WARNING ? PLAIN_PAUSED_WARNING : state.warning}</span>
        )}
        {showRequest && (
          <button onClick={request} disabled={busy} title={timing} style={btn}>
            {state.state === "failed" ? "다시 요청" : "프로필 갱신 요청"}
          </button>
        )}
        {state.state === "requested" && (
          <button onClick={cancel} disabled={busy} style={btnMuted}>요청 취소</button>
        )}
        {/* idle·요청 불가는 kind마다 갈래가 다르다(상태기 차단 절). 이 안내문은 **최초 검증 대기** 하나의 말이고,
            차단(ambiguous)은 state.text가 이미 탈출구를 말하므로 덧붙이면 서로 다른 말이 겹친다. */}
        {state.state === "idle" && !state.canRequest && state.text === NO_PROFILE_PENDING_TEXT && (
          <span style={{ fontSize: FS[0], color: "var(--muted)" }}>{REFRESH_PENDING_HINT[kind]}</span>
        )}
      </div>
      {/* 결정 8: 잠긴 절은 버튼을 막지 않고 갱신에서 자동 스킵(applySectionProposals skippedLocked) — links·소속은 갱신. */}
      {lockedSectionCount > 0 && (
        <span style={{ fontSize: FS[0], color: "var(--muted)" }}>잠긴 절 {lockedSectionCount}개는 갱신되지 않습니다(links·소속은 갱신)</span>
      )}
      <span style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>
        {/* 감사 B5 A104: 구 CLI 명령(`npm run notes:run -- --once --job verify.<kind>`) 노출 → 잡 관리의 [지금 실행]으로 안내 */}
        {timing}. 바로 돌리려면 <Link href="/status/jobs" style={{ color: "var(--link)" }}>{plain ? "자동 처리 화면" : "잡 관리"}</Link>의 [지금 실행]
      </span>
      {msg && <span style={{ fontSize: FS[0], color: "var(--muted)" }}>{msg}</span>}
    </div>
  );
}
