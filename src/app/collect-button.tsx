"use client";

import { useState } from "react";
import Link from "next/link";
import { currentPathWithQuery, withFrom } from "./nav-back";
import { ACTION } from "./terms";
import { apiCall } from "@/app/api-call";
import { FS, FS_BADGE } from "@/app/home/home-scale";
import { pdfSourceOf, type CollectKey } from "@/ingest/collect-rule";
import { COLLECT_BIBLIO_LABEL, COLLECT_BIBLIO_TITLE } from "@/papers/no-pdf";

type CollectInput = CollectKey & { title?: string | null };

type CollectState = "idle" | "queued" | "exists";

/** 들일 수 있나 — 수집 입구(collectPaper)와 같은 규칙 한 벌(src/ingest/collect-rule.ts canCollect — 신원 또는 공개 PDF 주소). 2026-11-25부터 PDF가 없다는
 *  것은 거절 사유가 아니다(서지만 있는 논문으로 들인다) — 옛 "PDF 없음" 표지(NoPdfMark)는 그래서 걷었다. */
export { canCollect } from "@/ingest/collect-rule";

/** 버튼 글자 — 받을 PDF가 있으면 "+ 수집", 없으면 "+ 서지만 수집"(collect-rule pdfSourceOf — 입구가 서지만 있는 논문으로 만드는 같은 갈래). title = 그 뜻. */
export function collectLabel(input: CollectKey): { label: string; title: string } {
  return pdfSourceOf(input) === null
    ? { label: COLLECT_BIBLIO_LABEL, title: COLLECT_BIBLIO_TITLE }
    : { label: "+ 수집", title: "서재로 들인다 — PDF를 받아 서지를 채운 뒤 지도에 들어온다" };
}

/** 응답 → 다음 상태. queued·exists 밖(not_collectable·비-200·깨진 본문)은 **idle로 되돌리고 사유 한 줄**을 준다 —
 *  "queued"에 남겨 두면 버튼이 영구 비활성이 된다(audit A29). graph3 스텁 팝오버의 수집 버튼과 같은 복구 규칙. */
export function collectOutcome(data: unknown): { state: CollectState; paperId: string | null; note: string | null } {
  const d = (data ?? {}) as { result?: unknown; paperId?: unknown; error?: unknown };
  if (d.result === "queued" || d.result === "exists") {
    return { state: d.result, paperId: typeof d.paperId === "string" ? d.paperId : null, note: null };
  }
  if (d.result === "not_collectable") return { state: "idle", paperId: null, note: "들일 신원이 없다(arXiv·Semantic Scholar·DOI 없음)" };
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

  const { label, title } = collectLabel(input);
  const button = (
    <button
      onClick={handleClick}
      title={title}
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
      {label}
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
