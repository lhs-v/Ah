"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

export function AttachPdf({ paperId }: { paperId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setErr(null);
    const body = new FormData();
    body.append("file", file);
    const res = await fetch(`/api/papers/${paperId}/attach`, { method: "POST", body });
    setBusy(false);
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      setErr(j.error ?? "업로드 실패");
      return;
    }
    router.refresh();
  }

  return (
    <section style={{ border: "1px dashed var(--border)", borderRadius: 8, padding: "0.75rem", margin: "0 0 12px", background: "var(--surface)" }}>
      <p style={{ fontSize: 13, margin: "0 0 0.5rem", color: "var(--text)" }}>
        이 논문은 아직 원문 PDF가 없습니다. PDF를 올리면 본문 추출·임베딩 파이프라인이 이어집니다.
      </p>
      <input type="file" accept="application/pdf" onChange={onChange} disabled={busy} />
      {busy && <span style={{ fontSize: 12, marginLeft: 8 }}>업로드 중…</span>}
      {err && <p style={{ color: "var(--err)", fontSize: 12 }}>{err}</p>}
    </section>
  );
}
