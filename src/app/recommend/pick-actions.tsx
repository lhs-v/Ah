"use client";

/**
 * /recommend 표 1 "이번 묶음"의 행동 칸(2026-10-21 추천 스펙 §4) — 미처리면 [+ 수집](arXiv 또는 공개 PDF가 있는 행 — 둘 다 없으면 [+ 서지만 수집]:
 * 서지만 있는 논문으로 들인다, 2026-11-25)·[관심 없음],
 * 처리됐으면 그 사실(수집함 → 논문 열기 · 관심 없음). 홈 블록과 같은 API·같은 낙관 갱신(누르면 처리됨으로, 실패면 되돌리고 사유).
 * 성공하면 router.refresh() — 측정 줄·지난 묶음 표가 같은 요청에서 다시 선다.
 */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiCall } from "@/app/api-call";
import { CollectButton } from "@/app/collect-button";
import { canCollect } from "@/ingest/collect-rule";
import { withFrom } from "@/app/nav-back";
import { ACTION } from "@/app/terms";
import { FS, GAP, RADIUS } from "@/app/home/home-scale";
import type { RecommendAction } from "@/recommend/vocab";

export type PickActionRow = {
  id: string; s2Id: string; arxivId: string | null; openAccessPdfUrl: string | null; title: string; action: RecommendAction | null; paperId: string | null;
};

const quietBtn: React.CSSProperties = {
  fontSize: FS[0], padding: "4px 10px", borderRadius: RADIUS, border: "1px solid var(--border)", background: "transparent",
  color: "var(--muted)", cursor: "pointer", whiteSpace: "nowrap",
};

export function PickActions({ row }: { row: PickActionRow }) {
  const router = useRouter();
  const [local, setLocal] = useState<RecommendAction | null>(row.action);
  const [note, setNote] = useState<string | null>(null);

  async function dismiss() {
    setLocal("dismissed");
    setNote(null);
    const r = await apiCall<unknown>(`/api/recommend/${row.id}/dismiss`, "POST", {});
    if (!r.ok) {
      setLocal(null); // 실패면 되돌린다
      setNote(`관심 없음 실패 — ${r.error}`);
      return;
    }
    router.refresh();
  }

  if (local === "collected") {
    return row.paperId
      ? <Link href={withFrom(`/papers/${row.paperId}`, "/recommend")} style={{ fontSize: FS[0], color: "var(--link)" }}>수집함 · {ACTION.openPaper}</Link>
      : <span style={{ fontSize: FS[0], color: "var(--muted)" }}>수집함</span>;
  }
  if (local === "dismissed") return <span style={{ fontSize: FS[0], color: "var(--muted)" }}>관심 없음</span>;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: GAP.inner }}>
      {canCollect(row) ? (
        <CollectButton
          input={{ s2Id: row.s2Id, arxivId: row.arxivId, title: row.title, openAccessPdfUrl: row.openAccessPdfUrl }}
          recommendationId={row.id}
          onDone={(ok) => { if (ok) router.refresh(); }}
        />
      ) : null}
      <button type="button" onClick={dismiss} style={quietBtn}>관심 없음</button>
      {note && <span style={{ fontSize: FS[0], color: "var(--muted)" }}>{note}</span>}
    </span>
  );
}
