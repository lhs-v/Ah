"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type Item = { citingId: string; citedId: string; citingTitle: string; citedTitle: string; signals: { matchKey?: string; excerpt?: string } };

export default function ReconcilePage() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState(false);
  const load = () => {
    setError(false);
    fetch("/api/reconcile").then((r) => r.json()).then(setItems).catch(() => setError(true));
  };
  useEffect(() => { load(); }, []);

  const decide = async (it: Item, approve: boolean) => {
    await fetch("/api/reconcile", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ citingId: it.citingId, citedId: it.citedId, approve }),
    });
    load();
  };

  return (
    <main style={{ maxWidth: 800, margin: "0 auto", padding: "1rem" }}>
      <p style={{ fontSize: 13, marginTop: 0 }}>
        <Link href="/library" style={{ color: "var(--link)" }}>← 라이브러리</Link>
      </p>
      <h1 style={{ marginTop: 0 }}>인용 대사</h1>
      <p style={{ fontSize: 13, color: "var(--muted)" }}>
        퍼지 매칭(3층 키)만 여기로 온다 — 승인하면 지도에 반영되고, 거절은 영구 억제된다.
      </p>
      {error ? <p style={{ color: "#e05d5d" }}>목록을 불러오지 못했습니다.</p> : items === null ? <p>불러오는 중…</p> : items.length === 0 ? <p>대기 중인 제안이 없습니다.</p> : (
        items.map((it) => (
          <article key={`${it.citingId}|${it.citedId}`} style={{ border: "1px solid var(--border)", borderRadius: 8, padding: "0.8rem", marginBottom: 8 }}>
            <div><strong>{it.citingTitle}</strong> → {it.citedTitle}</div>
            <div style={{ fontSize: 12, color: "var(--muted)", margin: "6px 0" }}>근거: {it.signals.matchKey ?? "fuzzy"} · 발췌: "…{it.signals.excerpt ?? "(없음)"}…"</div>
            <button onClick={() => decide(it, true)} style={{ marginRight: 8 }}>승인</button>
            <button onClick={() => decide(it, false)}>거절</button>
          </article>
        ))
      )}
    </main>
  );
}
