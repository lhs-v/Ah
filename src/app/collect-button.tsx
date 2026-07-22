"use client";

import { useState } from "react";
import Link from "next/link";

type CollectInput = {
  s2Id?: string | null;
  arxivId?: string | null;
  title?: string | null;
  openAccessPdfUrl?: string | null;
};

type CollectState = "idle" | "queued" | "exists";

/**
 * [+ 수집] 버튼 — POST /api/papers/collect 후:
 *   queued → "수집 중…" 비활성
 *   exists → 기존 논문 링크로 교체
 * references-tab.tsx 와 /gaps page.tsx 에서 재사용. (§3.1·§5.1)
 */
export function CollectButton({ input }: { input: CollectInput }) {
  const [state, setState] = useState<CollectState>("idle");
  const [paperId, setPaperId] = useState<string | null>(null);

  async function handleClick() {
    setState("queued");
    try {
      const res = await fetch("/api/papers/collect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const data = (await res.json()) as { result: string; paperId?: string };
      if (data.result === "queued" || data.result === "exists") {
        setState(data.result as CollectState);
        setPaperId(data.paperId ?? null);
      }
    } catch {
      // 네트워크 오류 시 idle로 복구
      setState("idle");
    }
  }

  if (state === "queued") {
    return (
      <button
        disabled
        style={{
          fontSize: 12,
          padding: "4px 10px",
          borderRadius: 6,
          border: "1px solid #3a4a6a",
          background: "#1a2340",
          color: "var(--muted)",
          cursor: "not-allowed",
          whiteSpace: "nowrap",
        }}
      >
        수집 중…
      </button>
    );
  }

  if (state === "exists" && paperId) {
    return (
      <Link
        href={`/papers/${paperId}`}
        style={{ fontSize: 12, color: "var(--link)" /* G-2b: 링크색 리터럴 → 토큰(NLP hue 분리 후 잔존 정리) */, marginLeft: 4 }}
      >
        보기 →
      </Link>
    );
  }

  return (
    <button
      onClick={handleClick}
      style={{
        fontSize: 12,
        padding: "4px 10px",
        borderRadius: 6,
        border: "1px solid var(--ok-border)",
        background: "var(--ok-bg)",
        color: "var(--ok)",
        cursor: "pointer",
        whiteSpace: "nowrap",
      }}
    >
      + 수집
    </button>
  );
}
