"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/** [지금 재평가] 버튼 + 런 진행 중 3초 폴링 (router.refresh — 서버 컴포넌트 재조회). */
export function Controls({ runActive, lastRunLabel }: { runActive: boolean; lastRunLabel: string }) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (!runActive) return;
    const t = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(t);
  }, [runActive, router]);
  return (
    <p style={{ fontSize: 13 }}>
      <button
        disabled={runActive}
        onClick={async () => {
          const res = await fetch("/api/milestones/evaluate", { method: "POST" });
          setMsg(res.ok ? "평가를 큐에 넣었습니다 — 워커가 곧 실행합니다." : ((await res.json()) as { error?: string }).error ?? "실패");
          router.refresh();
        }}
      >
        {runActive ? "평가 진행 중…" : "지금 재평가"}
      </button>
      <span style={{ marginLeft: 8, color: "#777" }}>{msg ?? lastRunLabel}</span>
    </p>
  );
}

export function DecideButtons({ proposalId }: { proposalId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const decide = async (decision: "approve" | "reject") => {
    setBusy(true);
    await fetch(`/api/proposals/${proposalId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    router.refresh();
  };
  return (
    <div style={{ marginTop: 6 }}>
      <button disabled={busy} onClick={() => decide("approve")}>승인</button>
      <button disabled={busy} onClick={() => decide("reject")} style={{ marginLeft: 6 }}>거절</button>
    </div>
  );
}
