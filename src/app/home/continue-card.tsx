"use client";

// 질문: "어디까지 읽었지?" · 근거: 가장 확실한 다음 행동 — 최상단 좌 (스펙 §6).
// reading-store는 localStorage(클라)라 SSR이 못 내려준다 → mounted 가드로 하이드레이션 불일치 방지.
// 진행 기록 없으면 "최근 추가 1편 시작하기"로 폴백(서버가 recentFallback 전달).

import { useEffect, useState } from "react";
import Link from "next/link";
import { latestReading } from "@/viewer/reading-store";
import { withFrom } from "@/app/nav-back";

type Fallback = { id: string; title: string } | null;

export default function ContinueCard({
  titles,
  recentFallback,
}: {
  titles: Record<string, string>;
  recentFallback: Fallback;
}) {
  const [mounted, setMounted] = useState(false);
  const [state, setState] = useState<{ paperId: string; title: string; percent: number } | null>(null);

  useEffect(() => {
    setMounted(true);
    const r = latestReading();
    if (!r) return;
    const title = titles[r.paperId];
    if (!title) return; // 삭제된 논문 등 제목 맵에 없으면 폴백으로
    setState({ paperId: r.paperId, title, percent: Math.round(r.ratio * 100) });
  }, [titles]);

  // 하이드레이션 안정: 서버·클라 초기 렌더 동일(빈 뼈대). mount 후에만 실제 상태.
  const card = (children: React.ReactNode) => (
    <section
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: "0.8rem 0.9rem",
        minHeight: 92,
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      <div style={{ fontSize: 11, color: "var(--muted)", letterSpacing: 0.3 }}>이어읽기</div>
      {children}
    </section>
  );

  if (!mounted) {
    return card(<div style={{ fontSize: 13, color: "var(--muted)" }}>&nbsp;</div>);
  }

  if (state) {
    return card(
      <Link
        href={withFrom(`/papers/${state.paperId}`, "/")}
        style={{ textDecoration: "none", color: "inherit", display: "flex", flexDirection: "column", gap: 8 }}
      >
        <div style={{ fontSize: 15, fontWeight: 600, lineHeight: 1.35 }}>{state.title}</div>
        {/* 진행률 바 — 다크 토큰(border/link)만 사용 */}
        <div style={{ height: 6, borderRadius: 999, background: "var(--border)", overflow: "hidden" }}>
          <div style={{ width: `${state.percent}%`, height: "100%", background: "var(--link)" }} />
        </div>
        <div style={{ fontSize: 12, color: "var(--muted)" }}>{state.percent}% · 이어읽기 →</div>
      </Link>,
    );
  }

  if (recentFallback) {
    return card(
      <Link
        href={withFrom(`/papers/${recentFallback.id}`, "/")}
        style={{ textDecoration: "none", color: "inherit", display: "flex", flexDirection: "column", gap: 6 }}
      >
        <div style={{ fontSize: 15, fontWeight: 600, lineHeight: 1.35 }}>{recentFallback.title}</div>
        <div style={{ fontSize: 12, color: "var(--muted)" }}>최근 추가 1편 시작하기 →</div>
      </Link>,
    );
  }

  return card(
    <div style={{ fontSize: 13, color: "var(--muted)" }}>
      아직 읽던 논문이 없습니다 —{" "}
      <Link href="/library" style={{ color: "var(--link)" }}>서재에서 시작하세요</Link>
    </div>,
  );
}
