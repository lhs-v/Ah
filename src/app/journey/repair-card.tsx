"use client";

// 복구 카드(스펙 §4.A) — 구 app/inbox/inbox-client.tsx의 ④ 재개 대기 행을 그대로 옮긴 것.
// API 무변: arXiv 재해소는 POST /api/papers/[id]/retry, PDF 첨부는 POST /api/papers/[id]/attach.
import { useState } from "react";
import type { RefObject } from "react";
import { btn, chip, inputStyle } from "./card-style";
import type { JourneyCardData } from "@/journey/card-data";

type RepairData = Extract<JourneyCardData, { stage: "repair" }>;

export default function RepairCard({
  data, onDone, primaryActionRef,
}: {
  data: RepairData;
  onDone?: (paperId: string) => void;
  /** 한 편 모드 Enter가 누를 기본 버튼 — 여기서는 [재해소]다(본문이 없으면 그 버튼 자체가 없다). */
  primaryActionRef?: RefObject<HTMLButtonElement | null>;
}) {
  const paper = data.paper;
  const [arxivId, setArxivId] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const retry = async () => {
    setBusy(true);
    setMsg(null);
    const res = await fetch(`/api/papers/${paper.id}/retry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(arxivId.trim() ? { arxivId: arxivId.trim() } : {}),
    });
    if (!res.ok) {
      setMsg("재시도 실패");
      setBusy(false);
      return;
    }
    onDone?.(paper.id);
  };

  const upload = async (file: File) => {
    setBusy(true);
    setMsg(null);
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`/api/papers/${paper.id}/attach`, { method: "POST", body: form });
    if (!res.ok) {
      setMsg("업로드 실패(PDF만)");
      setBusy(false);
      return;
    }
    onDone?.(paper.id);
  };

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={chip(paper.status === "needs_review" ? "gold" : "err")}>
          {paper.status === "needs_review" ? "메타 미해소" : "실패"}
        </span>
        {/* 제목을 카드가 직접 낸다 — 이 카드는 목록 행 밖(한 편 모드·Home·논문 페이지)에서도 서고,
            그때 "어느 논문이 멈췄나"를 말해 주는 것은 이 줄뿐이다(meta-card와 같은 관례). */}
        <strong style={{ fontSize: 14, color: "var(--text)", flex: "1 1 160px", minWidth: 0 }}>
          {paper.title ?? "(제목 없음)"}
        </strong>
        <span style={{ fontSize: 13, color: "var(--muted)" }}>
          {paper.hasPdf ? "본문은 있습니다 — 메타를 해소하면 이어집니다" : "본문(PDF)이 없습니다"}
        </span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
        {/* 본문이 없으면 메타 재해소로 풀리지 않는다(업로드가 유일한 출구) — status='ready'인데 pdf가
            없는 조합에서 retry가 "재시도할 실패 잡이 없습니다" 404로 떨어지는 것을 화면에서 막는다. */}
        {paper.hasPdf && (
          <>
            <input
              value={arxivId}
              onChange={(e) => setArxivId(e.target.value)}
              placeholder="arXiv ID (예: 2401.00001)"
              aria-label="arXiv ID 수동 입력"
              style={{ ...inputStyle, minWidth: 170 }}
            />
            <button ref={primaryActionRef} onClick={retry} disabled={busy} style={btn("approve")}>
              {arxivId.trim() ? "arXiv로 재해소" : "제목 재검색"}
            </button>
          </>
        )}
        {!paper.hasPdf && (
          <label style={{ ...btn("approve"), display: "inline-flex", alignItems: "center" }}>
            PDF 업로드
            <input
              type="file"
              accept="application/pdf,.pdf"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload(f);
              }}
              style={{ display: "none" }}
            />
          </label>
        )}
        {msg && <span style={{ fontSize: 11, color: "var(--err)" }}>{msg}</span>}
      </div>
    </div>
  );
}
