"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiCall } from "@/app/api-call";
import { FS } from "@/app/home/home-scale";

export default function RetryButton({ paperId }: { paperId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  return (
    <button
      disabled={busy}
      style={{ fontSize: FS[0], marginTop: 4 }}
      onClick={async (e) => {
        // 라이브러리 카드에서는 Link 안에 있어 네비게이션을 막아야 한다 (논문 헤더 등 다른 위치에선 무해)
        e.preventDefault();
        setBusy(true);
        try {
          await apiCall(`/api/papers/${paperId}/retry`, "POST");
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
