"use client";

// 질문: "다음에 뭘 읽지?" · 근거: 이어읽기 다음 행동 — ContinueCard 하단(스펙 §5·§6).
// 위젯 근거: 서재 중심성(내부 피인용×2) × 세계 인용(log10) × 트렌딩(+1) 상위 후보 중, 아직 안 읽은
// 것만 1~2편 제시. reading-store(localStorage·클라)라 SSR이 못 걸러 → mounted 가드 후 필터.
// 필터 계약(플랜): 완독(ratio≥0.9) 제외 · 진행 중(읽기 기록 존재) 제외 → 순수 미착수 상위 2.

import { useEffect, useState } from "react";
import Link from "next/link";
import { loadProgress } from "@/viewer/reading-store";

// 클라 안전 형태(서버 next-read.ts의 NextReadItem 부분집합 — DB 모듈을 클라 번들에 끌지 않으려 재선언).
export type NextReadItem = {
  paperId: string;
  title: string;
  internalCitations: number;
  worldCitations: number;
};

/** 세계 인용수 축약 표기: 1000 이상은 "N.NK"(예: 1234 → "1.2K"), 미만은 그대로. */
function formatWorld(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

export default function NextReadCard({ candidates }: { candidates: NextReadItem[] }) {
  const [mounted, setMounted] = useState(false);
  const [shown, setShown] = useState<NextReadItem[]>([]);

  useEffect(() => {
    setMounted(true);
    // 클라 필터(플랜): 읽기 기록이 있으면 제외 — 완독(≥0.9)이든 진행 중이든. 진행 중은 ContinueCard가,
    // 다음 읽기는 순수 미착수만 담당해 역할이 겹치지 않는다. loadProgress가 null이면 미착수.
    const fresh = candidates.filter((c) => loadProgress(c.paperId) === null);
    setShown(fresh.slice(0, 2));
  }, [candidates]);

  // 하이드레이션 안정: mount 전엔 렌더하지 않는다(서버·클라 초기 동일 = 빈 것).
  if (!mounted || shown.length === 0) return null;

  return (
    <section
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: "0.7rem 0.9rem",
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div style={{ fontSize: 11, color: "var(--muted)", letterSpacing: 0.3 }}>
        다음 읽기 <span style={{ opacity: 0.7 }}>· 서재 중심성 × 미읽음 × 트렌딩</span>
      </div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        {shown.map((c) => (
          <li key={c.paperId} style={{ minWidth: 0 }}>
            <Link
              href={`/papers/${c.paperId}`}
              style={{ textDecoration: "none", color: "inherit", display: "flex", flexDirection: "column", gap: 2 }}
            >
              <span
                style={{
                  fontSize: 14,
                  fontWeight: 600,
                  lineHeight: 1.35,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  display: "block",
                }}
                title={c.title}
              >
                {c.title}
              </span>
              {/* 근거 한 줄(플랜): "서재 인용 N · 세계 N.NK" */}
              <span style={{ fontSize: 12, color: "var(--muted)" }}>
                서재 인용 {c.internalCitations} · 세계 {formatWorld(c.worldCitations)} →
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
