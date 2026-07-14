"use client";

import { useRouter } from "next/navigation";

const OPTIONS = [
  { value: "added", label: "최신 추가순" },
  { value: "citations", label: "인용수" },
  { value: "year", label: "연도" },
] as const;

export type SortKey = (typeof OPTIONS)[number]["value"];

export default function SortSelect({ current }: { current: SortKey }) {
  const router = useRouter();
  return (
    <select
      value={current}
      onChange={(e) => router.push(`/?sort=${e.target.value}`)}
      style={{
        background: "var(--surface)",
        color: "var(--muted)",
        border: "1px solid var(--border)",
        borderRadius: 6,
        fontSize: 13,
        padding: "2px 6px",
        cursor: "pointer",
      }}
    >
      {OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
