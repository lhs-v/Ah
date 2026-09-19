"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { loadProgress } from "@/viewer/reading-store";
import { getPaperNextAction, type PaperNextAction, type PaperNextActionInput } from "@/insights/paper-next-action";

type Props = {
  base: Omit<PaperNextActionInput, "readingProgress">;
  initialAction: PaperNextAction;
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

  useEffect(() => {
    const progress = loadProgress(base.paperId);
    setAction(getPaperNextAction({ ...base, readingProgress: progress?.ratio ?? null }));
  }, [base]);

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
      <Link
        href={action.href}
        style={{
          flex: "0 0 auto",
          color: "#07131b",
          background: ACCENT[action.kind],
          borderRadius: 6,
          padding: "7px 11px",
          fontSize: 12,
          fontWeight: 700,
          textDecoration: "none",
          whiteSpace: "nowrap",
        }}
      >
        {action.label} →
      </Link>
    </section>
  );
}
