"use client";

/**
 * /status/jobs 잡 표의 한 행(스펙 §6-3 · J6·J7).
 *
 * 한 줄에는 판단에 필요한 것만(J6): 잡(+ⓘ 무엇·언제·왜 세 줄 호버) · 상태 · 주기/상한 · 마지막 · 다음 ·
 * 행 끝 스위치·[지금 실행](BullMQ/Sidekiq 큐 표 · GitHub Actions [Run] 관례 — J7). 나머지(설명 전문 ·
 * 주기/상한 편집 · "다르게" 덮어쓰기 · 최근 5회차)는 <details> 펼침에 둔다 — <details>인 이유는 구 /status
 * 이력 표와 같다(클라 상태 없이 접히고, 30초 router.refresh()가 열림을 닫지 않는다).
 *
 * [지금 실행] = POST /api/jobs/[id]/run → 202(T8 requestJobRun 경유 — 수동 실행의 유일한 입구, R20). "요청했습니다"이지
 * "완료"가 아니다(웹은 LLM을 안 부른다). 데몬이 꺼져 있어도 manual_requested_at 표지가 남아 다음 기동에
 * 돈다(스펙 §4 — NOTIFY 유실 대비). 202 본문의 providerPaused가 있으면(그 공급자가 정지 상태) 행 메시지에
 * 경고를 덧붙인다(R42 — 응답을 완전히 무시하지 않는다).
 * "다르게"(J3)는 공급자·모델·effort 세 칸을 한 묶음으로 켜고 끈다 — 끄면 셋 다 null(전역 상속)로 저장.
 * usesProvider가 아닌 잡(판정·수확)에는 칸이 없다(공급자 정책의 영향을 안 받는다 — 레지스트리).
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { JOB_META } from "@/jobs/registry-meta";
import { fmtAbs, fmtWhen } from "@/app/format-time";
import type { JobRowView, RunView } from "@/jobs/view";
import {
  JOB_GRID, PROVIDERS, RECENT_PER_JOB, ROW_STATUS_VIEW, describeLines, initialDraft, jobPolicyPatchOf,
  nextText, providerModelText, rateOf, runStatusView,
  type LlmOptions, type OverrideDraft, type Provider,
} from "./labels";

const inputStyle: React.CSSProperties = {
  padding: "0.25rem 0.4rem", fontSize: 13, background: "var(--bg, #0d1220)",
  border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)",
};
const labelStyle: React.CSSProperties = { fontSize: 12, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 3 };
const ellipsis: React.CSSProperties = { minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };

/** "다르게" 칸 — props만 받는다(상태는 JobRow가 든다). 켜져 있을 때만 세 칸이 DOM에 선다. */
export function OverrideFields(props: {
  draft: OverrideDraft;
  options: LlmOptions;
  disabled: boolean;
  onChange: (d: OverrideDraft) => void;
}) {
  const { draft, options } = props;
  return (
    <div data-override={draft.on ? "on" : "off"} style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
      <label style={{ ...labelStyle, flexDirection: "row", alignItems: "center", gap: 6 }}>
        <input
          type="checkbox"
          name="override-on"
          checked={draft.on}
          disabled={props.disabled}
          onChange={(e) => props.onChange({ ...draft, on: e.target.checked })}
        />
        다르게 — 이 잡만 전역 LLM 정책 대신
      </label>
      {draft.on && (
        <>
          <label style={labelStyle}>
            공급자
            <select
              name="override-provider"
              value={draft.provider}
              // 공급자를 바꾸면 모델·effort 어휘가 달라진다 — 이전 공급자의 값을 끌고 가지 않는다.
              onChange={(e) => props.onChange({ on: true, provider: e.target.value as Provider, model: null, effort: null })}
              style={inputStyle}
            >
              {PROVIDERS.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label style={labelStyle}>
            모델
            <select
              name="override-model"
              value={draft.model ?? ""}
              onChange={(e) => props.onChange({ ...draft, model: e.target.value === "" ? null : e.target.value })}
              style={inputStyle}
            >
              <option value="">전역 칸 따름</option>
              {options[draft.provider].models.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label style={labelStyle}>
            effort
            <select
              name="override-effort"
              value={draft.effort ?? ""}
              onChange={(e) => props.onChange({ ...draft, effort: e.target.value === "" ? null : e.target.value })}
              style={inputStyle}
            >
              <option value="">전역 칸 따름</option>
              {options[draft.provider].efforts.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </label>
        </>
      )}
    </div>
  );
}

function RecentRuns({ runs }: { runs: readonly RunView[] }) {
  if (runs.length === 0) return <p style={{ fontSize: 12, color: "var(--muted)", margin: 0 }}>최근 회차 없음</p>;
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 2 }}>
      {runs.map((r) => {
        const s = runStatusView(r.status, r.finishedAt);
        return (
          <li key={r.id} data-run={r.id} style={{ fontSize: 12, color: "var(--muted)", display: "flex", gap: 8, minWidth: 0 }}>
            <span style={{ flex: "0 0 auto" }}>{fmtAbs(new Date(r.startedAt))}</span>
            <span style={{ flex: "0 0 auto", color: s.color }}>{s.label}</span>
            <span style={{ flex: "1 1 auto", ...ellipsis }} title={r.summary}>{r.summary}</span>
            <span style={{ flex: "0 0 auto" }}>{providerModelText(r)}</span>
          </li>
        );
      })}
    </ul>
  );
}

export default function JobRow(props: { row: JobRowView; recent: readonly RunView[]; options: LlmOptions; now: number }) {
  const { row, options, now } = props;
  const meta = JOB_META[row.id];
  const router = useRouter();
  const [busy, setBusy] = useState<null | "toggle" | "run" | "save">(null);
  const [msg, setMsg] = useState<string | null>(null);
  // 30초 router.refresh()는 클라 상태를 보존한다 — 이 화면이 enabled의 유일한 작성자라 로컬 값이 곧 서버 값이다.
  const [enabled, setEnabled] = useState(row.policy.enabled);
  const [rate, setRate] = useState<number | null>(rateOf(row));
  const [draft, setDraft] = useState<OverrideDraft>(initialDraft(row));
  const base = `/api/jobs/${encodeURIComponent(row.id)}`;

  // 구 note-policy.tsx 관례: 진행 중 비활성 · 실패는 본문 error를 그대로 · 성공은 router.refresh().
  async function send(kind: "toggle" | "run" | "save", url: string, body: unknown, done: string): Promise<boolean> {
    setBusy(kind);
    setMsg(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg(`실패: ${String((data as { error?: unknown }).error ?? res.status).slice(0, 160)}`);
        return false;
      }
      // [지금 실행] 202 본문의 providerPaused(T8 requestJobRun 경유, R20·R42) — 정지 공급자면 경고를 덧붙인다.
      const paused = (data as { providerPaused?: string }).providerPaused;
      setMsg(paused ? `${done} — ${paused} 공급자가 정지 상태라 재개(또는 대기) 후에 처리됩니다.` : done);
      router.refresh();
      return true;
    } catch (e) {
      setMsg(`오류: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function toggle() {
    if (busy) return;
    const next = !enabled;
    setEnabled(next); // 낙관 갱신 — 실패하면 되돌린다
    const ok = await send("toggle", `${base}/policy`, { enabled: next }, next ? "켰습니다." : "껐습니다 — 다음 판정부터 돌지 않습니다.");
    if (!ok) setEnabled(!next);
  }

  async function runNow() {
    if (busy) return;
    await send("run", `${base}/run`, {}, "요청했습니다 — 데몬이 곧 1회 실행합니다(창·주기·상한 무시).");
  }

  async function save() {
    if (busy) return;
    await send("save", `${base}/policy`, jobPolicyPatchOf(meta, rate, draft), "저장했습니다.");
  }

  const st = enabled
    ? ROW_STATUS_VIEW[row.status === "off" ? "idle" : row.status]
    : ROW_STATUS_VIEW.off;
  // "마지막"은 끝난 회차라 finishedAt 자리에 그 시각을 넘긴다(runStatusView는 null 여부만 본다).
  const last = row.last ? runStatusView(row.last.status, row.last.at) : null;
  const lines = describeLines(row.describe);
  const btn = (accent: boolean): React.CSSProperties => ({
    fontSize: 12, padding: "0.25rem 0.6rem", borderRadius: 6, background: "var(--surface)",
    border: `1px solid ${accent ? "var(--accent-teal)" : "var(--border)"}`,
    color: accent ? "var(--accent-teal)" : "var(--text)", fontWeight: accent ? 600 : 400,
    cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1,
  });

  return (
    <div data-job={row.id} style={{ borderBottom: "1px solid var(--border)" }}>
      <div style={{ display: "grid", gridTemplateColumns: JOB_GRID, gap: 8, alignItems: "baseline", padding: "0.45rem 0.4rem" }}>
        <span style={{ ...ellipsis, fontSize: 13, color: "var(--text)" }}>
          {row.label}{" "}
          <span title={lines.join("\n")} aria-label={`${row.label} 설명`} style={{ cursor: "help", color: "var(--muted)", fontSize: 12 }}>
            ⓘ
          </span>
        </span>
        <span style={{ fontSize: 12, color: st.color }}>{st.label}</span>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>{row.cadence}</span>
        <span style={{ ...ellipsis, fontSize: 12, color: "var(--muted)" }} title={row.last?.summary ?? ""}>
          {row.last && last ? (
            <>
              <span style={{ color: last.color }}>{last.label}</span>
              {" · "}{fmtWhen(new Date(row.last.at), now)}{" · "}{row.last.summary}
            </>
          ) : (
            "아직 없음"
          )}
        </span>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>{nextText(row.next, now)}</span>
        <span style={{ display: "flex", gap: 6, justifyContent: "flex-end", alignItems: "center" }}>
          <label style={{ fontSize: 12, color: "var(--muted)", display: "flex", alignItems: "center", gap: 4 }}>
            <input type="checkbox" name="enabled" checked={enabled} disabled={busy != null} onChange={toggle} />
            켜짐
          </label>
          <button
            onClick={runNow}
            disabled={busy != null}
            title="창·주기·상한을 무시하고 1단위(주기 잡은 1회차)를 곧바로 실행합니다"
            style={btn(true)}
          >
            지금 실행
          </button>
        </span>
      </div>

      <details style={{ padding: "0 0.4rem 0.5rem" }}>
        <summary style={{ fontSize: 11, color: "var(--muted)", cursor: "pointer" }}>
          펼치기 — 설명 · 설정 · 최근 {RECENT_PER_JOB}회
        </summary>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 8 }}>
          <dl style={{ margin: 0, fontSize: 12, color: "var(--text)", display: "grid", gridTemplateColumns: "36px 1fr", gap: "2px 8px" }}>
            <dt style={{ color: "var(--muted)" }}>무엇</dt>
            <dd style={{ margin: 0 }}>{row.describe.what}</dd>
            <dt style={{ color: "var(--muted)" }}>언제</dt>
            <dd style={{ margin: 0 }}>{row.describe.when}</dd>
            <dt style={{ color: "var(--muted)" }}>왜</dt>
            <dd style={{ margin: 0 }}>{row.describe.why}</dd>
          </dl>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
            <label style={labelStyle}>
              {row.mode === "periodic" ? "주기(일)" : "시간당 상한"}
              <input
                type="number"
                name="rate"
                min={row.mode === "periodic" ? 1 : 0}
                placeholder="기본값"
                value={rate ?? ""}
                onChange={(e) => setRate(e.target.value === "" ? null : Number(e.target.value))}
                style={{ ...inputStyle, width: 72 }}
              />
            </label>
            {meta.usesProvider && (
              <OverrideFields draft={draft} options={options} disabled={busy != null} onChange={setDraft} />
            )}
            <button onClick={save} disabled={busy != null} style={btn(false)}>저장</button>
          </div>
          <RecentRuns runs={props.recent.slice(0, RECENT_PER_JOB)} />
        </div>
      </details>
      {msg && <div style={{ fontSize: 12, color: "var(--muted)", padding: "0 0.4rem 0.4rem" }}>{msg}</div>}
    </div>
  );
}
