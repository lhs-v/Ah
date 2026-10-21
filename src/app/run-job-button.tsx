"use client";

/**
 * [지금 실행] 부품 한 벌 — /status/jobs 잡 행(job-row.tsx)과 /recommend [새로 뽑기](2026-10-21 추천 스펙 §4)가 같은 버튼을 쓴다.
 * 요청은 POST /api/jobs/[id]/run(수동 실행의 유일한 입구 — src/jobs/manual-request.ts requestJobRun, R20) → 202 "받았다"(완료가 아니다 —
 * 실행은 상주 데몬). 202 본문의 providerPaused가 있으면 그 공급자가 정지 상태라는 경고를 덧붙인다(R42).
 *   RunJobButton  — 모양만(잡 행은 같은 행의 스위치·저장과 busy 상태를 나눠 쓰므로 요청은 행이 한다)
 *   RunJobAction  — 버튼 + 요청 + 결과 문구 한 묶음(혼자 서는 자리 — /recommend)
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiCall, serverError } from "@/app/api-call";
import { CHIP_MIN_H, FS, GAP } from "@/app/home/home-scale";

export const RUN_NOW_TITLE = "창·주기·상한을 무시하고 1단위(주기 잡은 1회차)를 곧바로 실행합니다";

/** 요청 한 번 → 결과 문구. ok면 router.refresh()는 부르는 쪽이 한다. */
export async function requestJobRun(jobId: string, done: string): Promise<{ ok: boolean; msg: string }> {
  const r = await apiCall<{ providerPaused?: string }>(`/api/jobs/${encodeURIComponent(jobId)}/run`, "POST", {});
  if (!r.ok && r.status === 0) return { ok: false, msg: `오류: ${r.error}` };
  if (!r.ok) return { ok: false, msg: `실패: ${String(serverError(r) ?? r.status).slice(0, 160)}` };
  const paused = r.data.providerPaused;
  return { ok: true, msg: paused ? `${done} — ${paused} 공급자가 정지 상태라 재개(또는 대기) 후에 처리됩니다.` : done };
}

export function RunJobButton(props: { label: string; text?: string; title?: string; busy: boolean; onClick: () => void }) {
  const text = props.text ?? "지금 실행";
  return (
    <button
      type="button"
      onClick={props.onClick}
      disabled={props.busy}
      aria-label={`${props.label} ${text}`}
      title={props.title ?? RUN_NOW_TITLE}
      style={{
        fontSize: FS[0], padding: "0.25rem 0.6rem", minHeight: CHIP_MIN_H, borderRadius: 6, background: "var(--surface)",
        border: "1px solid var(--accent-teal)", color: "var(--accent-teal)", fontWeight: 600,
        cursor: props.busy ? "default" : "pointer", opacity: props.busy ? 0.6 : 1,
      }}
    >
      {text}
    </button>
  );
}

export function RunJobAction(props: { jobId: string; label: string; text: string; title: string; done: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  async function run() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await requestJobRun(props.jobId, props.done);
      setMsg(r.msg);
      if (r.ok) router.refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: GAP.inner }}>
      <RunJobButton label={props.label} text={props.text} title={props.title} busy={busy} onClick={run} />
      {msg && <span style={{ fontSize: FS[0], color: "var(--muted)" }}>{msg}</span>}
    </span>
  );
}
