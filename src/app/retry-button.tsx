"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function RetryButton({ paperId }: { paperId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  return (
    <button
      disabled={busy}
      style={{ fontSize: 12, marginTop: 4 }}
      onClick={async (e) => {
        e.preventDefault(); // 카드 Link 네비게이션 방지
        setBusy(true);
        try {
          await fetch(`/api/papers/${paperId}/retry`, { method: "POST" });
        } finally {
          setBusy(false);
          router.refresh();
        }
      }}
    >
      {busy ? "재시도 중…" : "재시도"}
    </button>
  );
}
