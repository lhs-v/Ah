"use client";

import { useCallback, useContext, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { loadProgress } from "@/viewer/reading-store";
import { getPaperNextAction, type PaperNextAction, type PaperNextActionInput } from "@/insights/paper-next-action";
import JourneyCard from "@/app/journey/journey-card";
import type { JourneyCardData } from "@/journey/card-data";
import { ReaderBridgeContext } from "./reader-shell";
import { FS, FS_BADGE } from "@/app/home/home-scale";

type Props = {
  base: Omit<PaperNextActionInput, "readingProgress">;
  initialAction: PaperNextAction;
};

/** CTA 버튼/링크 공통 형태 — 노트 단계만 <button>이라 두 요소가 같은 모양을 쓰게 뽑아 둔다. */
const cta: React.CSSProperties = {
  flex: "0 0 auto",
  color: "#07131b",
  borderRadius: 6,
  padding: "7px 11px",
  fontSize: FS[0],
  fontWeight: 700,
  textDecoration: "none",
  whiteSpace: "nowrap",
};

const ACCENT: Record<PaperNextAction["kind"], string> = {
  repair: "var(--err)",
  triage: "var(--accent-gold)",
  continue: "var(--accent-teal)",
  review: "var(--accent-gold)",
  note: "var(--accent-teal)",
  explore: "var(--link)",
};

/** 문서 허브에서 개인 연구 루프의 다음 한 걸음을 항상 보여준다. */
export default function PaperNextAction({ base, initialAction }: Props) {
  const [action, setAction] = useState(initialAction);
  const bridge = useContext(ReaderBridgeContext);

  useEffect(() => {
    const progress = loadProgress(base.paperId);
    setAction(getPaperNextAction({ ...base, readingProgress: progress?.ratio ?? null }));
  }, [base]);

  // 노트 단계 — PaperTabs가 채운 revealNoteSection(개요 탭 전환 + 요소 폴링 + 스크롤·펄스)을 부른다.
  // 브리지가 아직/전혀 없으면 href로 이동해 최소한 논문 개요에는 닿게 한다(조용한 무동작 금지).
  // 회수 단계(tab: highlights)도 같은 라우트 안의 탭 전환이라 같은 모양 — revealHighlights 브리지(2026-10-20 /review 은퇴).
  const anchor = action.anchor;
  const tab = action.tab;
  const href = action.href;
  const reveal = useCallback(() => {
    if (anchor && bridge?.revealNoteSection) bridge.revealNoteSection(anchor);
    else if (tab === "highlights" && bridge?.revealHighlights) bridge.revealHighlights();
    else window.location.assign(href);
  }, [anchor, tab, bridge, href]);

  const ctaSkin = { background: ACCENT[action.kind] };

  return (
    <section
      aria-label="이 논문의 다음 행동"
      style={{
        marginBottom: 14,
        padding: "10px 12px",
        borderLeft: `3px solid ${ACCENT[action.kind]}`,
        background: "var(--surface)",
        borderRadius: 6,
        display: "flex",
        alignItems: "center",
        gap: 12,
        flexWrap: "wrap",
      }}
    >
      <div style={{ flex: 1, minWidth: 180 }}>
        <div style={{ fontSize: FS_BADGE, color: "var(--muted)", textTransform: "uppercase", letterSpacing: 0.5 }}>
          다음 행동
        </div>
        <div style={{ marginTop: 2, fontSize: FS[0], color: "var(--text)", lineHeight: 1.45 }}>{action.reason}</div>
      </div>
      {/* anchor가 붙은 단계(노트)·tab이 붙은 단계(회수 — 하이라이트 탭)는 **같은 라우트 안의 탭 전환**이라 링크로는 닿지 않는다 —
          버튼으로 revealNoteSection·revealHighlights 브리지를 부른다(리뷰 라운드 2 · 2026-10-20). 그 외는 기존 링크 그대로.
          버튼 리셋은 fontFamily만 상속시킨다: `font: "inherit"` 단축 속성은 cta의 fontSize·fontWeight까지
          되돌려 노트 CTA만 작고 보통 굵기로 떨어진다(리뷰 라운드 3). 순서도 cta 앞이어야 한다. */}
      {action.anchor || action.tab ? (
        <button type="button" onClick={reveal} style={{ fontFamily: "inherit", ...cta, border: "none", cursor: "pointer", ...ctaSkin }}>
          {action.label} →
        </button>
      ) : (
        <Link href={action.href} style={{ ...cta, ...ctaSkin }}>
          {action.label} →
        </Link>
      )}
    </section>
  );
}

/**
 * 논문 허브 헤더의 한 자리(§6.2) — **단계가 주인을 정한다**.
 *   repair·confirm_meta·classify·suggest → 여정 카드 `variant="collapsed"`(제목 줄 + 펼치기).
 *   done(또는 카드 데이터 없음) → 기존 "다음 행동" 배지.
 * 판정이 page.tsx(서버 컴포넌트)에 있으면 렌더 테스트가 닿지 못해 여기로 내렸다 —
 * 치환 규칙의 유일한 거처다(paper-next-action-render.test.tsx가 두 분기를 다 핀한다).
 *
 * 카드 데이터는 서버가 `loadJourneyCardData` **1방**으로 이미 읽어 넘긴다(클라 재조회 없음).
 * onDone은 `router.refresh()` — 서버 컴포넌트를 다시 태워 카드가 다음 단계로 바뀌거나 배지로
 * 돌아오게 한다(낙관 갱신을 이 자리에 두지 않는 이유: 헤더는 논문 페이지 전체 데이터의 요약이라
 * 일부만 앞질러 바꾸면 아래 탭들과 어긋난다).
 */
export function PaperHeaderAction({
  journeyCard,
  base,
  initialAction,
  from,
}: {
  journeyCard: JourneyCardData | null;
  base: Omit<PaperNextActionInput, "readingProgress">;
  initialAction: PaperNextAction;
  from: string;
}) {
  const router = useRouter();
  if (journeyCard && journeyCard.stage !== "done") {
    return <JourneyCard data={journeyCard} variant="collapsed" from={from} onDone={() => router.refresh()} />;
  }
  return <PaperNextAction base={base} initialAction={initialAction} />;
}
