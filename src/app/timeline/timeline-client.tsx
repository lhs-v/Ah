"use client";

import { useRouter } from "next/navigation";
import type { TimelineItem } from "@/graph/timeline";

export default function TimelineClient({ items }: { items: TimelineItem[] }) {
  const router = useRouter();
  const years = items.map((i) => i.year);
  const minYear = Math.min(...years);
  const maxYear = Math.max(...years);
  const span = Math.max(1, maxYear - minYear);

  const width = 1000;
  const leftPad = 60;
  const rightPad = 40;
  const usable = width - leftPad - rightPad;
  const x = (year: number) => leftPad + ((year - minYear) / span) * usable;

  const byYear = new Map<number, TimelineItem[]>();
  for (const it of items) {
    const arr = byYear.get(it.year) ?? [];
    arr.push(it);
    byYear.set(it.year, arr);
  }

  const rowHeight = 26;
  let maxRows = 0;
  for (const arr of byYear.values()) maxRows = Math.max(maxRows, arr.length);
  const height = 80 + maxRows * rowHeight;
  const axisY = height - 40;

  const ticks: number[] = [];
  for (let y = Math.floor(minYear / 10) * 10; y <= maxYear; y += 10) ticks.push(y);

  return (
    <div style={{ overflowX: "auto", padding: "1rem" }}>
      <svg width={width} height={height} style={{ fontSize: 12 }}>
        <line x1={leftPad} y1={axisY} x2={width - rightPad} y2={axisY} stroke="#999" />
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} y1={axisY - 4} x2={x(t)} y2={axisY + 4} stroke="#999" />
            <text x={x(t)} y={axisY + 20} textAnchor="middle" fill="#777">{t}</text>
          </g>
        ))}
        {[...byYear.entries()].flatMap(([year, arr]) =>
          arr.map((it, idx) => {
            const cx = x(year);
            const cy = axisY - 20 - idx * rowHeight;
            const color = it.kind === "milestone" ? "#f39c12" : "#3498db";
            return (
              <g
                key={it.id}
                style={{ cursor: "pointer" }}
                onClick={() => router.push(`/papers/${it.id}`)}
              >
                <line x1={cx} y1={cy} x2={cx} y2={axisY} stroke="#ddd" />
                <circle cx={cx} cy={cy} r={5} fill={color} />
                <text x={cx + 8} y={cy + 4} fill="#333">
                  {it.title.length > 28 ? it.title.slice(0, 28) + "…" : it.title}
                </text>
              </g>
            );
          }),
        )}
      </svg>
      <p style={{ fontSize: 12, color: "#777" }}>
        <span style={{ color: "#f39c12" }}>●</span> 이정표 &nbsp;
        <span style={{ color: "#3498db" }}>●</span> 업로드 논문 &nbsp;— 클릭하면 논문 페이지로 이동
      </p>
    </div>
  );
}
