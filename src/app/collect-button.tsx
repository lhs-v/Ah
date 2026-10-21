"use client";

import { useState } from "react";
import Link from "next/link";
import { currentPathWithQuery, withFrom } from "./nav-back";
import { ACTION } from "./terms";
import { apiCall } from "@/app/api-call";
import { FS, FS_BADGE } from "@/app/home/home-scale";

type CollectInput = {
  s2Id?: string | null;
  arxivId?: string | null;
  title?: string | null;
  openAccessPdfUrl?: string | null;
};

type CollectState = "idle" | "queued" | "exists";

/** 수집 경로가 있나 — collectPaper 규칙 그대로(arXiv 또는 공개 PDF). 없으면 버튼 대신 NoPdfMark. */
export const canCollect = (r: { arxivId?: string | null; openAccessPdfUrl?: string | null }) => !!(r.arxivId || r.openAccessPdfUrl);

/**
 * 버튼 자리의 "PDF 없음"(추천 묶음 — 홈·/recommend). arXiv도 공개 PDF도 없는 편에서 자리가 비어 "버튼이 안 보인다"가 되지 않게
 * 왜 없는지를 한 마디로 둔다. 배지 글자·--muted(새 색·치수 없음).
 */
export function NoPdfMark() {
  return (
    <span title="arXiv에도 공개 PDF에도 없어 본문을 받을 수 없다 — S2 페이지에서 직접 확인" style={{ fontSize: FS_BADGE, color: "var(--muted)", whiteSpace: "nowrap" }}>
      PDF 없음
    </span>
  );
}

/** 응답 → 다음 상태. queued·exists 밖(not_collectable·비-200·깨진 본문)은 **idle로 되돌리고 사유 한 줄**을 준다 —
 *  "queued"에 남겨 두면 버튼이 영구 비활성이 된다(audit A29). graph3 스텁 팝오버의 수집 버튼과 같은 복구 규칙. */
export function collectOutcome(data: unknown): { state: CollectState; paperId: string | null; note: string | null } {
  const d = (data ?? {}) as { result?: unknown; paperId?: unknown; error?: unknown };
  if (d.result === "queued" || d.result === "exists") {
    return { state: d.result, paperId: typeof d.paperId === "string" ? d.paperId : null, note: null };
  }
  if (d.result === "not_collectable") return { state: "idle", paperId: null, note: "수집할 PDF 경로가 없다(arXiv·OA PDF 없음)" };
  return { state: "idle", paperId: null, note: typeof d.error === "string" && d.error ? `수집 실패 — ${d.error}` : "수집 실패 — 다시 시도" };
}

/**
 * [+ 수집] 버튼 — POST /api/papers/collect 후:
 *   queued → "수집 중…" 비활성
 *   exists → 기존 논문 링크로 교체
 *   그 밖 → [+ 수집]으로 복귀 + 사유 한 줄(재시도 가능)
 * references-tab.tsx 와 /recommend 원천별 보기(옛 /gaps 표 — 2026-10-21 흡수)에서 재사용. (§3.1·§5.1)
 * 추천 한 편(2026-10-21 추천 스펙 §4 — 홈 "밖에서 이번 주"·/recommend): recommendationId를 넘기면 입장 경로 recommend로 만들고 원장에
 * collected를 적는다(서버 한 트랜잭션). onStart·onDone은 그 행의 낙관 갱신(누르면 행이 사라지고, 실패면 돌아온다)용 — ok = queued·exists.
 */
export function CollectButton({ input, recommendationId, onStart, onDone }: {
  input: CollectInput;
  recommendationId?: string;
  onStart?: () => void;
  onDone?: (ok: boolean) => void;
}) {
  const [state, setState] = useState<CollectState>("idle");
  const [paperId, setPaperId] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function handleClick() {
    setState("queued");
    setNote(null);
    onStart?.();
    const body = recommendationId ? { ...input, entryVia: "recommend", recommendationId } : input;
    // 실패 본문도 collectOutcome이 읽는다(400 {result:"not_collectable"}) — apiCall의 실패 data가 그 본문이다.
    const r = await apiCall<unknown>("/api/papers/collect", "POST", body);
    if (r.status === 0) {
      // 네트워크 오류 시 idle로 복구
      setState("idle");
      setNote("수집 실패 — 다시 시도");
      onDone?.(false);
      return;
    }
    const out = collectOutcome(r.data);
    setState(out.state);
    setPaperId(out.paperId);
    setNote(out.note);
    onDone?.(out.state !== "idle");
  }

  if (state === "queued") {
    return (
      <button
        disabled
        style={{
          fontSize: FS[0],
          padding: "4px 10px",
          borderRadius: 6,
          border: "1px solid #3a4a6a",
          background: "#1a2340",
          color: "var(--muted)",
          cursor: "not-allowed",
          whiteSpace: "nowrap",
        }}
      >
        수집 중…
      </button>
    );
  }

  if (state === "exists" && paperId) {
    return (
      <Link
        href={withFrom(`/papers/${paperId}`, currentPathWithQuery("/library"))} // 수집 뒤에만 서는 링크라 window 경로를 읽어도 수화와 어긋나지 않는다
        style={{ fontSize: FS[0], color: "var(--link)" /* G-2b: 링크색 리터럴 → 토큰(NLP hue 분리 후 잔존 정리) */, marginLeft: 4 }}
      >
        {ACTION.openPaper}
      </Link>
    );
  }

  const button = (
    <button
      onClick={handleClick}
      style={{
        fontSize: FS[0],
        padding: "4px 10px",
        borderRadius: 6,
        border: "1px solid var(--ok-border)",
        background: "var(--ok-bg)",
        color: "var(--ok)",
        cursor: "pointer",
        whiteSpace: "nowrap",
      }}
    >
      + 수집
    </button>
  );
  if (!note) return button;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      {button}
      <span style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>{note}</span>
    </span>
  );
}
