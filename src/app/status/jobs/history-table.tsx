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
  HISTORY_LIMIT, NUM_CELL, STATUS_COL_W, filterRuns, fmtRunDuration, historyJobOptions, providerModelText, runStatusView,
} from "./labels";
import { FS, FS_BADGE, GAP, TABLE_ROW_H } from "@/app/home/home-scale";

// 열 순서 = 중요도(잡 → 언제 → 얼마나 → 어떻게 끝났나 → 무엇을 했나 → 누가 답했나). 상태 열 STATUS_COL_W — 5어휘 중 가장 긴 라벨이 잘리지
// 않는 폭(labels.ts 산식 — 옛 64는 "막힘(한도)" 기준, 2026-10-19 "중단(프로세스 종료)"로 120). 시각 열 152px — 한 줄 행(TABLE_ROW_H 32, 10-07 통일 3묶음)이라
// 상대·절대 시각을 두 줄이 아니라 "3분 전 · 09-23 11:57" 한 줄로 병기한다(절대 시각 병기는 사용자 요청 08-06 — 빼지 않는다): 12px ≈ 19자. 옛 84px 두 줄 자리.
const GRID = `96px 152px 60px ${STATUS_COL_W}px minmax(160px, 1fr) 128px`;
/** 열 합(96 + 152 + 60 + STATUS_COL_W + 160 + 128) + 간격 GAP.inner × 5 + 좌우 여백 16 — 옛 720(상태 열 64)에 상태 열이 는 만큼을 더한다.
 *  좁은 화면은 가로 스크롤(열을 접으면 "한 줄에 판단에 필요한 것"이 깨진다). */
const MIN_W = 720 + (STATUS_COL_W - 64);
const ellipsis: React.CSSProperties = { minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };
/** 머리·행 공통 — 한 줄 행 높이 TABLE_ROW_H, 위아래 여백 없이 높이로 세우고 좌우는 GAP.inner(잡 표와 같은 규격). */
const rowBase: React.CSSProperties = {
  display: "grid", gridTemplateColumns: GRID, gap: GAP.inner, alignItems: "center", minHeight: TABLE_ROW_H, padding: `0 ${GAP.inner}px`,
  borderBottom: "1px solid var(--border)",
};

export default function HistoryTable(props: { runs: readonly RunView[]; now: number }) {
  const [job, setJob] = useState("");
  const shown = filterRuns(props.runs, job).slice(0, HISTORY_LIMIT);
  const options = historyJobOptions(props.runs);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
      <label style={{ fontSize: FS[0], color: "var(--muted)", display: "flex", gap: 6, alignItems: "center" }}>
        잡 필터
        <select
          name="history-job"
          value={job}
          onChange={(e) => setJob(e.target.value)}
          style={{
            padding: "0.2rem 0.4rem", fontSize: FS[0], background: "var(--bg, #0d1220)",
            border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)",
          }}
        >
          <option value="">전체</option>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
      {shown.length === 0 ? (
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>
          {job === ""
            ? "아직 실행 이력이 없습니다 — 잡 행의 [지금 실행]으로 돌려볼 수 있습니다."
            : "최근 50건에 이 잡의 회차가 없습니다 — 잡 행을 펼치면 최근 5회가 보입니다."}
        </p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <div style={{ minWidth: MIN_W }}>
            {/* 숫자 열(소요)은 머리·칸이 같이 우측 + tabular-nums(NUM_CELL). */}
            <div style={{ ...rowBase, fontSize: FS_BADGE, color: "var(--muted)" }}>
              <span>잡</span><span>시각</span><span style={NUM_CELL}>소요</span><span>상태</span><span>요약</span><span>공급자/모델</span>
            </div>
            {shown.map((r) => {
              const s = runStatusView(r.status, r.finishedAt);
              const started = new Date(r.startedAt);
              return (
                <div key={r.id} data-run={r.id} style={{ ...rowBase, fontSize: FS[0] }}>
                  <span style={{ ...ellipsis, color: "var(--text)", fontSize: FS[0] }}>{r.label}</span>
                  <span style={{ ...ellipsis, fontVariantNumeric: "tabular-nums", color: "var(--muted)" }}>
                    {fmtWhen(started, props.now)} · {fmtAbs(started)}
                  </span>
                  <span style={{ ...NUM_CELL, color: "var(--muted)" }}>{fmtRunDuration(r.durationMs, r.finishedAt, r.status)}</span>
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
