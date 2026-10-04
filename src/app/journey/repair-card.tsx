"use client";

// 복구 카드(스펙 §4.A) — 구 app/inbox/inbox-client.tsx의 ④ 재개 대기 행을 옮긴 것. Home 정리 블록·논문 페이지가 쓴다.
// API 무변: 재해소·재시도는 POST /api/papers/[id]/retry, PDF 첨부는 POST /api/papers/[id]/attach.
// 갈래는 repairMode(src/journey/repair-mode.ts) 한 벌 — 인박스 수집 복구 카드와 같은 판정(서버 retry가 실제로 하는 일에 맞춘다):
//   rerun_failed  [다시 시도](실패한 잡 재실행 — arXiv 입력칸 없음) + PDF 업로드
//   resolve_meta  arXiv ID 입력 + [arXiv로 재해소 | 제목 재검색]
//   upload_only   PDF 업로드뿐
//   processing    행동 없음 — "처리 중 — 끝나면 사라진다"(기계 차례)
import { useState } from "react";
import { btn, chip, inputStyle } from "./card-style";
import type { JourneyCardData } from "@/journey/card-data";
import { PROCESSING_NOTE, repairMode } from "@/journey/repair-mode";
import { ingestStepLabel } from "@/ingest/step-labels";
import { apiCall } from "@/app/api-call";
import { FS, FS_BADGE, GAP } from "@/app/home/home-scale";

type RepairData = Extract<JourneyCardData, { stage: "repair" }>;

const STATUS_CHIP: Record<RepairData["paper"]["status"], string> = { needs_review: "메타 미해소", failed: "실패", processing: "처리 중" };

/** 본문 유무 한 줄 — 갈래마다 다음에 무엇이 이어지는지. */
function bodyLine(paper: RepairData["paper"]): string {
  const mode = repairMode(paper);
  if (mode === "processing") return PROCESSING_NOTE;
  if (mode === "resolve_meta") return "본문은 있습니다 — 메타를 해소하면 이어집니다";
  if (mode === "upload_only" || !paper.hasPdf) return "본문(PDF)이 없습니다";
  return "본문은 있습니다";
}

/** 근거 표시부 — 멈춘 사유(메타 미해소·실패 + 본문 유무) + 실패면 어느 단계에서 왜(최근 실패 잡)와 [다시 시도]가 하는 일.
 *  이 카드와 인박스 수집 복구 흐름 카드(app/inbox/repair-card.tsx — 행동은 무대가 그린다)가 같이 쓴다. */
export function RepairEvidence({ paper }: { paper: RepairData["paper"] }) {
  const failed = repairMode(paper) === "rerun_failed";
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: GAP.inner, flexWrap: "wrap" }}>
        <span style={chip(paper.status === "failed" ? "err" : "gold")}>
          {STATUS_CHIP[paper.status]}
        </span>
        {/* 제목을 카드가 직접 낸다 — 이 카드는 목록 행 밖(인박스 무대·Home·논문 페이지)에서도 서고,
            그때 "어느 논문이 멈췄나"를 말해 주는 것은 이 줄뿐이다(meta-card와 같은 관례). */}
        <strong style={{ fontSize: FS[1], color: "var(--text)", flex: "1 1 160px", minWidth: 0 }}>
          {paper.title ?? "(제목 없음)"}
        </strong>
        <span style={{ fontSize: FS[0], color: "var(--muted)" }}>{bodyLine(paper)}</span>
      </div>
      {paper.failure && (
        <div style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 4 }}>
          멈춘 단계: <span style={{ color: "var(--err)" }}>{ingestStepLabel(paper.failure.step)}</span>
          {paper.failure.error && <span title={paper.failure.error}> — {paper.failure.error}</span>}
        </div>
      )}
      {failed && (
        <div style={{ fontSize: FS_BADGE, color: "var(--muted)", marginTop: 4 }}>
          {paper.failure
            ? `다시 시도하면 실패한 단계(${ingestStepLabel(paper.failure.step)})를 다시 돌린다`
            : "다시 시도하면 실패한 잡을 다시 돌린다"}
        </div>
      )}
    </>
  );
}

export default function RepairCard({
  data, onDone,
}: {
  data: RepairData;
  onDone?: (paperId: string) => void;
}) {
  const paper = data.paper;
  const mode = repairMode(paper);
  const [arxivId, setArxivId] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const retry = async () => {
    setBusy(true);
    setMsg(null);
    // failed는 서버가 arXiv ID를 쓰지 않는다(repair-mode) — 보내지 않는다.
    const body = mode === "resolve_meta" && arxivId.trim() ? { arxivId: arxivId.trim() } : {};
    const r = await apiCall(`/api/papers/${paper.id}/retry`, "POST", body);
    if (!r.ok) {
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
    const r = await apiCall(`/api/papers/${paper.id}/attach`, "POST", form);
    if (!r.ok) {
      setMsg("업로드 실패(PDF만)");
      setBusy(false);
      return;
    }
    onDone?.(paper.id);
  };

  return (
    <div>
      <RepairEvidence paper={paper} />
      <div style={{ display: "flex", alignItems: "center", gap: GAP.inner, marginTop: 6, flexWrap: "wrap" }}>
        {mode === "resolve_meta" && (
          <>
            <input
              value={arxivId}
              onChange={(e) => setArxivId(e.target.value)}
              placeholder="arXiv ID (예: 2401.00001)"
              aria-label="arXiv ID 수동 입력"
              style={{ ...inputStyle, minWidth: 170 }}
            />
            <button onClick={retry} disabled={busy} style={btn("approve")}>
              {arxivId.trim() ? "arXiv로 재해소" : "제목 재검색"}
            </button>
          </>
        )}
        {mode === "rerun_failed" && (
          <button onClick={retry} disabled={busy} style={btn("approve")}>다시 시도</button>
        )}
        {(mode === "rerun_failed" || mode === "upload_only") && (
          <label style={{ ...btn(mode === "upload_only" ? "approve" : "reject"), display: "inline-flex", alignItems: "center" }}>
            PDF 업로드
            <input
              type="file"
              accept="application/pdf,.pdf"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = ""; // 실패 뒤 같은 파일을 다시 고를 수 있게(값이 같으면 change가 안 난다)
                if (f) upload(f);
              }}
              style={{ display: "none" }}
            />
          </label>
        )}
        {msg && <span style={{ fontSize: FS_BADGE, color: "var(--err)" }}>{msg}</span>}
      </div>
    </div>
  );
}
