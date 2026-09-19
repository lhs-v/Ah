"use client";

import { useCallback, useContext, useEffect, useState } from "react";
import Link from "next/link";
import { loadProgress } from "@/viewer/reading-store";
import { getPaperNextAction, type PaperNextAction, type PaperNextActionInput } from "@/insights/paper-next-action";
import { ReaderBridgeContext } from "./reader-shell";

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
  fontSize: 12,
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
  const anchor = action.anchor;
  const href = action.href;
  const revealNote = useCallback(() => {
    if (anchor && bridge?.revealNoteSection) bridge.revealNoteSection(anchor);
    else window.location.assign(href);
  }, [anchor, bridge, href]);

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
        <div style={{ fontSize: 11, color: "var(--muted)", textTransform: "uppercase", letterSpacing: 0.5 }}>
          다음 행동
        </div>
        <div style={{ marginTop: 2, fontSize: 13, color: "var(--text)", lineHeight: 1.45 }}>{action.reason}</div>
      </div>
      {/* anchor가 붙은 단계(노트)는 **같은 라우트 안의 탭 전환**이라 링크로는 닿지 않는다 —
          버튼으로 revealNoteSection 브리지를 부른다(리뷰 라운드 2). 그 외는 기존 링크 그대로.
          버튼 리셋은 fontFamily만 상속시킨다: `font: "inherit"` 단축 속성은 cta의 fontSize·fontWeight까지
          되돌려 노트 CTA만 작고 보통 굵기로 떨어진다(리뷰 라운드 3). 순서도 cta 앞이어야 한다. */}
      {action.anchor ? (
        <button type="button" onClick={revealNote} style={{ fontFamily: "inherit", ...cta, border: "none", cursor: "pointer", ...ctaSkin }}>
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
