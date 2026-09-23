"use client";

/**
 * /status/jobs 상단 띠(스펙 §6-1) — "지금 돌고 있나"를 한 줄에: 데몬(가동·마지막 틱·잠금) · 공급자 배지 ·
 * 오늘 호출/일일 총량.
 *
 * 공급자 배지가 [재개]를 같은 자리에 두는 이유는 구 노트 정책 카드의 정지 안내(PausedNotice)와 같다: "고장이 아니라
 * 한도다"와 "누르면 이어진다"가 한 자리에 있어야 사람이 러너 로그를 뒤지지 않는다. 달라진 점은 정지가
 * **공급자별**이라는 것(§3 — claude가 막혀도 codex·Ollama·수확 잡은 계속 돈다). until이 오면 데몬이 스스로
 * 재개하므로(R2) [재개]는 "기다리지 않고 지금"일 뿐이다.
 * lastTickAt·pausedUntil은 R17·R32대로 ISO 문자열 — fmtWhen·providerState 입구에서만 Date로 바꾼다.
 * 클라 컴포넌트 — 값 import는 labels·format-time(순수)뿐, 상태 형상은 @/jobs/view 타입만.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { fmtWhen } from "@/app/format-time";
import type { JobsStateView } from "@/jobs/view";
import { PROVIDERS, providerState, type Provider } from "./labels";

export default function StatusStrip(props: {
  daemon: JobsStateView["daemon"];
  providers: JobsStateView["providers"];
  today: JobsStateView["today"];
  now: number;
}) {
  const { daemon, providers, today, now } = props;
  const router = useRouter();
  const [busy, setBusy] = useState<Provider | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function resume(p: Provider) {
    if (busy) return;
    setBusy(p);
    setMsg(null);
    try {
      const res = await fetch("/api/jobs/resume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: p }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg(`재개 실패: ${String((data as { error?: unknown }).error ?? res.status).slice(0, 160)}`);
      } else {
        setMsg(`${p} 재개했습니다 — 데몬이 막혔던 잡부터 이어갑니다.`);
        router.refresh();
      }
    } catch (e) {
      setMsg(`오류: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  }

  const capHit = today.cap != null && today.calls >= today.cap;
  return (
    <div style={{
      display: "flex", flexWrap: "wrap", gap: "6px 18px", alignItems: "center", fontSize: 12,
      background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "0.55rem 0.8rem",
    }}>
      <span data-part="daemon" style={{ color: "var(--text)" }}>
        <span aria-hidden="true" style={{ color: daemon.alive ? "var(--ok)" : "var(--err)" }}>●</span>
        {" "}데몬 {daemon.alive ? "가동" : "멈춤"}
        <span style={{ color: "var(--muted)" }}>
          {" · "}마지막 틱 {daemon.lastTickAt ? fmtWhen(new Date(daemon.lastTickAt), now) : "기록 없음"}
          {" · "}잠금 {daemon.lockHeld ? "보유" : "없음"}
        </span>
      </span>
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
                  fontSize: 11, padding: "0.15rem 0.6rem", minHeight: 32, borderRadius: 6, fontWeight: 600,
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
