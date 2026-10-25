"use client";

/**
 * /status/jobs 상단 띠(스펙 §6-1) — "지금 돌고 있나"를 한 줄에: 데몬(가동 · 틱 · 마지막 작업 · 잠금 · 기동) · 실패 중인 잡
 * (있을 때만 — labels.ts failingJobsView: 마지막 작업 1행에 가려지는 하루 1회 잡의 실패를 드러낸다) · 공급자 배지 ·
 * 오늘 호출/일일 총량.
 *
 * 데몬 칸은 두 사실을 **따로** 말한다(브리프 B1): "틱"은 데몬이 안전망마다 찍는 맥박(daemon_heartbeat — 살아서
 * 판정하고 있다), "마지막 작업"은 실제로 잡을 돌린 최신 기록(job_runs — 잡·상태). 종전 "마지막 틱"은 후자를 가리켜
 * 할 일 없는 데몬이 죽은 것처럼 읽혔고, 매 회차 실패하는 잡은 띠에 드러나지 않았다. 문구 조립은 labels.ts
 * daemonStripView 한 벌, 용어 풀이는 DAEMON_TERMS(데몬 칸 title 툴팁).
 *
 * 공급자 배지가 [재개]를 같은 자리에 두는 이유는 구 노트 정책 카드의 정지 안내(PausedNotice)와 같다: "고장이 아니라
 * 한도다"와 "누르면 이어진다"가 한 자리에 있어야 사람이 러너 로그를 뒤지지 않는다. 달라진 점은 정지가
 * **공급자별**이라는 것(§3 — claude가 막혀도 codex·수확 잡은 계속 돈다). until이 오면 데몬이 스스로
 * 재개하므로(R2) [재개]는 "기다리지 않고 지금"일 뿐이다.
 * 데몬 칸의 시각·pausedUntil은 R17·R32대로 ISO 문자열 — daemonStripView·providerState 입구에서만 Date로 바꾼다.
 * 클라 컴포넌트 — 값 import는 labels·format-time(순수)뿐, 상태 형상은 @/jobs/view 타입만.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { JobsStateView } from "@/jobs/view";
import {
  DAEMON_TERMS, PROVIDERS, daemonStripView, failingJobsView, providerState, type FailingInput, type Provider,
} from "./labels";
import { apiCall, serverError } from "@/app/api-call";
import { FS, FS_BADGE } from "@/app/home/home-scale";

export default function StatusStrip(props: {
  daemon: JobsStateView["daemon"];
  providers: JobsStateView["providers"];
  today: JobsStateView["today"];
  /** 잡 행(JobsStateView.jobs) — "실패 중" 칸의 재료(failingJobsView). */
  jobs: readonly FailingInput[];
  now: number;
}) {
  const { daemon, providers, today, jobs, now } = props;
  const router = useRouter();
  const [busy, setBusy] = useState<Provider | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function resume(p: Provider) {
    if (busy) return;
    setBusy(p);
    setMsg(null);
    try {
      const r = await apiCall("/api/jobs/resume", "POST", { provider: p });
      if (!r.ok && r.status === 0) {
        setMsg(`오류: ${r.error}`);
      } else if (!r.ok) {
        setMsg(`재개 실패: ${String(serverError(r) ?? r.status).slice(0, 160)}`);
      } else {
        setMsg(`${p} 재개했습니다 — 데몬이 막혔던 잡부터 이어갑니다.`);
        router.refresh();
      }
    } finally {
      setBusy(null);
    }
  }

  const capHit = today.cap != null && today.calls >= today.cap;
  const d = daemonStripView(daemon, now);
  const failing = failingJobsView(jobs);
  return (
    <div style={{
      display: "flex", flexWrap: "wrap", gap: "6px 18px", alignItems: "center", fontSize: FS[0],
      background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "0.55rem 0.8rem",
    }}>
      <span data-part="daemon" style={{ color: "var(--text)" }} title={DAEMON_TERMS.join("\n")}>
        <span aria-hidden="true" style={{ color: d.head.color }}>●</span>
        {" "}{d.head.label}
        <span style={{ color: "var(--muted)" }}>
          {" · "}<span style={{ color: d.tick.color }}>{d.tick.text}</span>
          {" · "}{d.work.lead}
          {d.work.status && <span style={{ color: d.work.status.color }}>{d.work.status.label}</span>}
          {" · "}{d.lock}
        </span>
        {d.started && <span style={{ color: "var(--muted)", fontSize: FS_BADGE }}>{" · "}{d.started}</span>}
      </span>
      {/* 정지 줄(2026-10-25 후속 5) — 왜 멈췄나: 사유(급정지면 오류색)와 로그 마지막 줄. 띠 한 줄을 늘이지 않게 제 줄을 쓴다. */}
      {d.stop && (
        <span data-part="daemon-stop" style={{ flexBasis: "100%", color: "var(--muted)", overflowWrap: "anywhere" }}>
          <span style={{ color: d.stop.crashed ? "var(--err)" : "var(--text)" }}>{d.stop.reason}</span>
          {d.stop.log && <>{" · "}{d.stop.log}</>}
        </span>
      )}
      {failing && <span data-part="failing" style={{ color: failing.color }} title={failing.title}>{failing.text}</span>}
      {PROVIDERS.map((p) => {
        const s = providerState(providers[p], now);
        return (
          <span key={p} data-provider={p} style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--text)" }}>
            <span aria-hidden="true" style={{ color: s.color }}>●</span>
            {p} {s.label}
            {s.paused && (
              <button
                type="button"
                onClick={() => resume(p)}
                disabled={busy != null}
                aria-label={`${p} 재개`}
                title="정지를 풀고 데몬을 깨웁니다(재개 예정 시각을 기다리지 않음)"
                style={{
                  fontSize: FS_BADGE, padding: "0.15rem 0.6rem", minHeight: 32, borderRadius: 6, fontWeight: 600,
                  border: "1px solid var(--accent-teal)", background: "var(--surface)", color: "var(--accent-teal)",
                  cursor: busy ? "default" : "pointer",
                }}
              >
                재개
              </button>
            )}
          </span>
        );
      })}
      <span data-part="today" style={{ color: capHit ? "var(--accent-gold)" : "var(--muted)" }}>
        오늘 호출 {today.calls}{today.cap != null ? ` / 총량 ${today.cap}` : " · 일일 총량 없음"}
      </span>
      {msg && <span role="status" style={{ flexBasis: "100%", color: "var(--muted)" }}>{msg}</span>}
    </div>
  );
}
