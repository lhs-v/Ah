"use client";

/**
 * /status/jobs 이력 표(스펙 §5 끝 · §6-5) — 최근 50 · 잡 필터 · 열 = 잡·시각·소요·상태·요약·공급자/모델.
 * 상태는 5어휘(STATUS_VOCAB) 그대로 — 구 /status가 blocked(한도)·aborted(좌초)를 "실패"로 적던 것(§1)을
 * 고친다. 공급자/모델은 **실제 답한 값**(job_runs.provider·model — 폴백이 답하면 보조 공급자가 찍힌다 — §3).
 * 필터는 클라 상태 하나(서버 재조회 없음) — 50행 안에서 거른다. 50행에 안 남는 수확 잡 회차(7~14일 주기)는 잡 행
 * 펼침의 "최근 5"(@/jobs/view loadRecentRunsByJob, R23)가 따로 답한다.
 * 행 타입은 T8 RunView 한 벌(R18) — 시각은 ISO 문자열이라 여기서 Date로 바꿔 포맷하고, 잡 칸은 r.label 그대로.
 */
import { useState } from "react";
import { fmtAbs, fmtWhen } from "@/app/format-time";
import type { RunView } from "@/jobs/view";
import {
  HISTORY_LIMIT, filterRuns, fmtRunDuration, historyJobOptions, providerModelText, runStatusView,
} from "./labels";

// 상태 열 64px — 5어휘 중 가장 긴 "막힘(한도)"이 잘리지 않는 폭(수정 라운드 1).
const GRID = "96px 84px 60px 64px minmax(160px, 1fr) 128px";
const ellipsis: React.CSSProperties = { minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };

export default function HistoryTable(props: { runs: readonly RunView[]; now: number }) {
  const [job, setJob] = useState("");
  const shown = filterRuns(props.runs, job).slice(0, HISTORY_LIMIT);
  const options = historyJobOptions(props.runs);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <label style={{ fontSize: 12, color: "var(--muted)", display: "flex", gap: 6, alignItems: "center" }}>
        잡 필터
        <select
          name="history-job"
          value={job}
          onChange={(e) => setJob(e.target.value)}
          style={{
            padding: "0.2rem 0.4rem", fontSize: 12, background: "var(--bg, #0d1220)",
            border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)",
          }}
        >
          <option value="">전체</option>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
      {shown.length === 0 ? (
        <p style={{ fontSize: 13, color: "var(--muted)", margin: 0 }}>
          {job === ""
            ? "아직 실행 이력이 없습니다 — 잡 행의 [지금 실행]으로 돌려볼 수 있습니다."
            : "최근 50건에 이 잡의 회차가 없습니다 — 잡 행을 펼치면 최근 5회가 보입니다."}
        </p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <div style={{ minWidth: 640 }}>
            <div style={{
              display: "grid", gridTemplateColumns: GRID, gap: 8, padding: "0.3rem 0.4rem",
              borderBottom: "1px solid var(--border)", fontSize: 11, color: "var(--muted)",
            }}>
              <span>잡</span><span>시각</span><span>소요</span><span>상태</span><span>요약</span><span>공급자/모델</span>
            </div>
            {shown.map((r) => {
              const s = runStatusView(r.status, r.finishedAt);
              return (
                <div
                  key={r.id}
                  data-run={r.id}
                  style={{
                    display: "grid", gridTemplateColumns: GRID, gap: 8, alignItems: "baseline",
                    padding: "0.4rem", borderBottom: "1px solid var(--border)", fontSize: 12,
                  }}
                >
                  <span style={{ ...ellipsis, color: "var(--text)", fontSize: 13 }}>{r.label}</span>
                  <span style={{ display: "flex", flexDirection: "column", gap: 1, color: "var(--muted)" }}>
                    <span>{fmtWhen(new Date(r.startedAt), props.now)}</span>
                    <span style={{ fontSize: 10, opacity: 0.75 }}>{fmtAbs(new Date(r.startedAt))}</span>
                  </span>
                  <span style={{ color: "var(--muted)" }}>{fmtRunDuration(r.durationMs, r.finishedAt)}</span>
                  <span style={{ color: s.color }}>{s.label}</span>
                  <span style={{ ...ellipsis, color: "var(--muted)" }} title={r.summary}>{r.summary}</span>
                  <span style={{ ...ellipsis, color: "var(--muted)" }}>{providerModelText(r)}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
