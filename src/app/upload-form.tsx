"use client";

import { useRef, useState, useEffect } from "react";
import { useRouter } from "next/navigation";

export default function UploadForm() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      {error && <p style={{ color: "#e05d5d" }}>{error}</p>}
    </form>
  );
}
