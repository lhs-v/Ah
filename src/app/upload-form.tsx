"use client";

import { useRef, useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export default function UploadForm() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // W1-A8: 업로드 성공 직후 그 논문 허브로 가는 진입로(id는 POST 201 응답) — 목록에서 다시 찾을 필요 없게.
  const [lastId, setLastId] = useState<string | null>(null);

  useEffect(() => {
    const t = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(t);
  }, [router]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const file = inputRef.current?.files?.[0];
    if (!file) return;
    setBusy(true);
    setError(null);
    setLastId(null);
    const form = new FormData();
    form.append("file", file);
    try {
      const res = await fetch("/api/papers", { method: "POST", body: form });
      if (!res.ok) {
        let msg = "업로드 실패";
        try {
          msg = (await res.json()).error ?? msg;
        } catch {
          // 500 등 JSON이 아닌 에러 응답 대응
        }
        setError(msg);
      } else {
        try {
          const { id } = (await res.json()) as { id?: string };
          if (id) setLastId(id);
        } catch {
          // 응답 파싱 실패 — 링크만 생략(업로드 자체는 성공)
        }
      }
    } catch {
      setError("네트워크 오류 — 서버에 연결할 수 없습니다");
    } finally {
      if (inputRef.current) inputRef.current.value = "";
      setBusy(false);
      router.refresh();
    }
  }

  return (
    <form onSubmit={onSubmit} style={{ marginBottom: "1.5rem" }}>
      <input ref={inputRef} type="file" accept="application/pdf" />
      <button type="submit" disabled={busy}>
        {busy ? "업로드 중…" : "PDF 업로드"}
      </button>
      {error && <p style={{ color: "var(--err)" }}>{error}</p>}
      {lastId && !error && (
        <p style={{ fontSize: 13 }}>
          <Link href={`/papers/${lastId}`} style={{ color: "var(--link)" }}>방금 올린 논문 →</Link>
        </p>
      )}
    </form>
  );
}
