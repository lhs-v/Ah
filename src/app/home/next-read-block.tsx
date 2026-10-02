"use client";

// Next Read(다음 읽기) 블록 — G-3 3라운드: "관측 일지" 섹션 폐지, 일지의 "다음 읽기" 행을
//   홈 우측 칼럼의 존재감 있는 추천 블록으로 승격. 추천 1편을 제목(15px)+근거 한 줄(11px muted)로.
//   박스 테두리 금지(G-3 G 장면형) — 타이포+여백 위계, 좌측 2px 액센트 보더만 허용(--link).
// 후보는 서버(loadNextReadCandidates 상위 5), 선택은 클라: reading-store(localStorage)로
//   순수 미착수 1편(진행 중은 읽기 큐 몫 — 구 NextReadCard 계약). mounted 가드로 하이드레이션 안정.

import { useEffect, useState } from "react";
import Link from "next/link";
import { loadProgress } from "@/viewer/reading-store";
import { withFrom } from "@/app/nav-back";
import { t } from "@/app/terms";
import { formatWorld } from "@/app/ui";
import { BUTTON_H, BUTTON_PAD_X, FS, FS_BADGE, GAP, RADIUS } from "./home-scale";

// 클라 안전 형태(서버 insights/next-read.ts NextReadItem의 부분집합 — DB 모듈 번들 격리, 기존 관례).
export type NextReadLite = {
  paperId: string;
  title: string;
  internalCitations: number;
  worldCitations: number;
};

export default function NextReadBlock({ candidates }: { candidates: NextReadLite[] }) {
  const [next, setNext] = useState<NextReadLite | null>(null);
  useEffect(() => {
    setNext(candidates.find((c) => loadProgress(c.paperId) === null) ?? null);
  }, [candidates]);

  if (!next) return null; // mount 전(SSR 포함)·미착수 후보 없음 — 블록 자체 미렌더(빈 껍데기 금지)

  return (
    <section style={{ borderLeft: "2px solid var(--link)", paddingLeft: 12, display: "flex", flexDirection: "column", gap: GAP.inner }}>
      <span style={{ fontSize: FS_BADGE, textTransform: "uppercase", letterSpacing: 0.8, color: "var(--muted)" }}>
        {t("nextRead")}
      </span>
      {/* 히어로 제목(§2 표) — 17px 2줄 클램프. 세 줄짜리 제목이 히어로를 밀어내면 같은 열의 읽기 큐·판단 대기가
          그만큼 첫 화면 아래로 밀린다(제목 한 칸이 열 전체의 위치를 흔들지 않게). */}
      <Link
        href={withFrom(`/papers/${next.paperId}`, "/")}
        title={next.title}
        style={{
          fontSize: FS[1], fontWeight: 600, lineHeight: 1.4, color: "var(--text)", textDecoration: "none",
          display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
        }}
      >
        {next.title}
      </Link>
      {/* 근거 한 줄(블랙박스 금지 — 구 NextReadCard 문구 유지) */}
      <span style={{ fontSize: FS[0], color: "var(--muted)" }}>
        서재 인용 {next.internalCitations} · 세계 {formatWorld(next.worldCitations)} — 아직 안 읽은 서재 중심 논문
      </span>
      {/* 홈의 유일한 큰 버튼(Fogg B=MAP — 동기가 가장 높은 행동 하나에만 준다. 업로드 독은 두 번째,
          정리 칩은 프롬프트만). 40px는 Fitts 하한이다(§2 표). */}
      <Link
        href={withFrom(`/papers/${next.paperId}`, "/")}
        style={{
          alignSelf: "flex-start", display: "inline-flex", alignItems: "center", height: BUTTON_H,
          padding: `0 ${BUTTON_PAD_X}px`, borderRadius: RADIUS, border: "1px solid var(--link)",
          color: "var(--link)", fontSize: FS[0], textDecoration: "none",
        }}
      >
        읽기 →
      </Link>
    </section>
  );
}
