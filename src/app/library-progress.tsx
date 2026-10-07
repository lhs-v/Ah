"use client";

// 행별 읽기 % 뱃지 — localStorage 값이라 서버가 못 내려준다. 클라이언트에서 hydrate.
// 없으면(미열람) 아무것도 렌더하지 않아 행 높이를 건드리지 않는다.

import { useEffect, useState } from "react";
import Link from "next/link";
import { loadProgress, latestReading } from "@/viewer/reading-store";
import { FS, FS_BADGE } from "@/app/home/home-scale";

export default function LibraryProgress({ paperId }: { paperId: string }) {
  const [ratio, setRatio] = useState<number | null>(null);

  useEffect(() => {
    const p = loadProgress(paperId);
    if (p) setRatio(p.ratio);
  }, [paperId]);

  if (ratio == null) return null;
  const percent = Math.round(ratio * 100);

  return (
    <span
      style={{
        fontSize: FS_BADGE,
        color: "var(--muted)",
        flex: "0 0 auto",
        marginLeft: 6,
      }}
      title={`읽음 ${percent}%`}
    >
      {percent}%
    </span>
  );
}

// 상단 "이어 읽기" 배너 — latestReading(localStorage)의 paperId를 서버가 내려준 제목 맵으로 해석.
// 제목 맵에 없는(삭제된) 논문이거나 저장이 없으면 미표시. 클라 hydrate 전엔 아무것도 안 그린다.
export function ContinueReading({ titles }: { titles: Record<string, string> }) {
  const [state, setState] = useState<{ paperId: string; title: string; percent: number } | null>(null);

  useEffect(() => {
    const r = latestReading();
    if (!r) return;
    const title = titles[r.paperId];
    if (!title) return; // 제목 맵에 없는 논문(삭제됨 등)은 배너에서 제외
    setState({ paperId: r.paperId, title, percent: Math.round(r.ratio * 100) });
  }, [titles]);

  if (!state) return null;

  return (
    <Link
      href={`/papers/${state.paperId}`}
      style={{
        display: "block",
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: "0.5rem 0.7rem",
        marginBottom: "0.8rem",
        textDecoration: "none",
        color: "inherit",
        fontSize: FS[0],
      }}
    >
      <span style={{ color: "var(--muted)" }}>이어 읽기: </span>
      <span style={{ fontWeight: 600 }}>{state.title}</span>
      <span style={{ color: "var(--muted)" }}> · {state.percent}%</span>
    </Link>
  );
}
