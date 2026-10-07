"use client";

// 노트 md 복사 버튼(H-1b 사용자 "개요를 복사해 다른 곳에 붙여넣기") — 전체 노트를 markdown 원문으로
// 클립보드에 복사. mermaid/표는 코드 원문이라 Notion·Obsidian·GitHub에서 붙여넣으면 렌더된다.
import { useState } from "react";
import { FS_BADGE } from "@/app/home/home-scale";

export default function NoteCopyButton({ markdown }: { markdown: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(markdown);
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        } catch {
          /* 클립보드 거부(권한·비보안 컨텍스트) — 조용히 무시 */
        }
      }}
      style={{
        font: "inherit", fontSize: FS_BADGE, padding: "3px 10px", borderRadius: 6,
        border: "1px solid var(--border)", background: "transparent",
        color: copied ? "var(--ok)" : "var(--link)", cursor: "pointer", flex: "0 0 auto",
      }}
    >
      {copied ? "복사됨 ✓" : "md 복사"}
    </button>
  );
}
