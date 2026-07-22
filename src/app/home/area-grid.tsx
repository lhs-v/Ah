"use client";

// 질문: "어느 분야가 쌓였/비었지?" · 근거: 분류 진입점 — 2열 우 (스펙 §6).
// 편수는 서버가 준다. 미읽음은 읽기 진행이 localStorage(클라)라 하이드레이션 후 계산(loadProgress).
// 클릭=/tasks?area=<slug>(분야 렌즈 딥링크 — 렌즈는 T8, 링크는 포워드 호환).

import { useEffect, useState } from "react";
import Link from "next/link";
import { loadProgress } from "@/viewer/reading-store";

export type AreaGridItem = { slug: string; name: string; hue: string; paperIds: string[] };

// 읽음 판정 임계: 진행률이 이 값 이상이면 "읽음"으로 간주(미읽음에서 제외).
const READ_THRESHOLD = 0.9;

export default function AreaGrid({ areas }: { areas: AreaGridItem[] }) {
  const [mounted, setMounted] = useState(false);
  const [readIds, setReadIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    setMounted(true);
    const read = new Set<string>();
    for (const a of areas) {
      for (const pid of a.paperIds) {
        const p = loadProgress(pid);
        if (p && p.ratio >= READ_THRESHOLD) read.add(pid);
      }
    }
    setReadIds(read);
  }, [areas]);

  return (
    <section
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: "0.8rem 0.9rem",
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div style={{ fontSize: 11, color: "var(--muted)", letterSpacing: 0.3 }}>내 분야</div>
      {areas.length === 0 ? (
        <div style={{ fontSize: 13, color: "var(--muted)" }}>아직 분류된 논문이 없습니다. 인박스에서 분류를 승인해 보세요.</div>
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {areas.map((a) => {
            const total = a.paperIds.length;
            const unread = mounted ? a.paperIds.filter((pid) => !readIds.has(pid)).length : null;
            return (
              <Link
                key={a.slug}
                href={`/tasks?area=${a.slug}`}
                style={{
                  textDecoration: "none",
                  color: "inherit",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  border: "1px solid var(--border)",
                  borderRadius: 999,
                  padding: "4px 10px",
                  fontSize: 12,
                }}
              >
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: a.hue, flex: "0 0 auto" }} />
                <span style={{ color: "var(--text)" }}>{a.name}</span>
                <span style={{ color: "var(--muted)" }}>{total}</span>
                {/* 미읽음: 하이드레이션 후에만(클라). 0이면 생략, mount 전엔 표시 안 함. */}
                {unread != null && unread > 0 && (
                  <span style={{ color: "var(--accent-gold)" }} title={`미읽음 ${unread}편`}>
                    · {unread} 미읽음
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}
