"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** §10 ④ 수동 실행 — weekly 전체/개별 스텝 버튼. 실행 중 표시 + 완료 시 서버 데이터 갱신(router.refresh). */

const STEP_BUTTONS: { job: string; label: string }[] = [
  { job: "cwc", label: "CWC" },
  { job: "s2", label: "S2 계량" },
  { job: "github", label: "GitHub" },
  { job: "conferences", label: "학회" },
  { job: "authors", label: "저자" },
  { job: "rebuild", label: "인용 재구축" },
  { job: "judge", label: "LLM 판정" },
  { job: "evolution", label: "진화 제안" },
];

export default function RunControls() {
  const router = useRouter();
  const [running, setRunning] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function run(job: string, label: string) {
    if (running) return;
    setRunning(job);
    setMsg(`${label} 실행 중…`);
    try {
      const res = await fetch("/api/ops/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) setMsg("이미 실행 중입니다.");
      else if (data.ok === false) setMsg(`${label} 실패: ${String(data.error ?? "").slice(0, 120)}`);
      else setMsg(`${label} 완료.`);
      router.refresh(); // 서버 페이지(신선도·이력·대기열) 재조회.
    } catch (e) {
      setMsg(`오류: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRunning(null);
    }
  }

  const btn = (active: boolean): React.CSSProperties => ({
    fontSize: 12,
    padding: "0.3rem 0.7rem",
    borderRadius: 6,
    border: "1px solid var(--border)",
    background: active ? "#1e2a52" : "var(--surface)",
    color: active ? "var(--accent-teal)" : "var(--text)",
    cursor: running ? "default" : "pointer",
    opacity: running && !active ? 0.5 : 1,
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button
          onClick={() => run("weekly", "주간 전체")}
          disabled={running != null}
          style={{ ...btn(running === "weekly"), fontWeight: 600, padding: "0.35rem 0.9rem" }}
        >
          주간 전체 실행
        </button>
        <span style={{ fontSize: 11, color: "var(--muted)" }}>또는 개별:</span>
        {STEP_BUTTONS.map((b) => (
          <button key={b.job} onClick={() => run(b.job, b.label)} disabled={running != null} style={btn(running === b.job)}>
            {b.label}
          </button>
        ))}
      </div>
      {msg && <div style={{ fontSize: 12, color: running ? "var(--accent-gold)" : "var(--muted)" }}>{msg}</div>}
    </div>
  );
}
