"use client";

/**
 * 대화 포착 unresolved 카드(2026-10-19 "대화에서 서재로 — MCP 커넥터 포착" 스펙 §4-3·§5) — 수집 복구 흐름 안의 셋째 카드 모양.
 * Claude가 대화에서 다룬 논문인데 어떤 논문인지 찾지 못했다(S2가 못 찾음 · S2 장애 · 아직 S2에 묻지 않음). S2가 알아본 논문은 arXiv에 없어도 카드가
 * 아니다 — 서재 논문으로 들어간다(2026-11-25 수집 입구 · 공개 PDF가 없으면 서지만 있는 논문 — 원장 술어 UNRESOLVED_CAPTURE가 가른다).
 * 논문 행이 아직 없으므로 근거는 원장 한 행이다: 제목 = ref 원문 · 이유(why) · 출처(앱·Code·웹 대화) · 시각 · 주제.
 *
 *   1 포착 재시도(local — 입력칸의 arXiv ID로 POST /api/capture/[id]/retry { arxivId }를 decide()로. 비었으면 입력칸 포커스) —
 *     업로드 독과 같은 파서(parseArxivInput)를 서버가 다시 돌린다. 성공하면 원장 행이 그 논문에 이어지고 이유가 why_note에 붙는다.
 *   2 무시(run — POST /api/capture/[id]/undo: 그 행에 undone_at). 되돌리기 취소는 이번 범위 밖 — 둘 다 되돌릴 수 없음.
 * 무대 계약(stage-contract.ts)만 지킨다 — repair-card.tsx가 stage === "capture"인 항목을 여기로 넘긴다.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiCall } from "@/app/api-call";
import { fmtAbs } from "@/app/format-time";
import type { CaptureRepairItem } from "@/inbox/load-repair"; // 타입만(로더는 서버 모듈)
import { CAPTURE_SURFACE_LABEL } from "@/capture/vocab";
import { FS, FS_BADGE, GAP } from "@/app/home/home-scale";
import type { EvidenceProps, StageAction, StageResult } from "./stage-contract";
import { field, mutedLine } from "./stage-parts";

export const CAPTURE_QUESTION = "대화에서 다룬 이 논문의 arXiv ID는?";
export const CAPTURE_TAG = "대화 포착";

const fieldLabel = { fontSize: FS_BADGE, color: "var(--muted)" } as const;
const row = { display: "flex", gap: GAP.inner, alignItems: "center", flexWrap: "wrap" } as const;
const LOCAL_RETRY = "capture-retry";
const short = (t: string, n = 40) => (t.length > n ? `${t.slice(0, n)}…` : t);

/** arXiv 검색 주소 — 사람이 ID를 찾아 넣는 곳(검색어 = ref 원문). */
export function arxivSearchHref(ref: string): string {
  return `https://arxiv.org/search/?query=${encodeURIComponent(ref)}&searchtype=all`;
}

/** 근거 셋째 줄 — "앱 대화 · 10-19 14:00 · 주제 MoE"(출처가 없으면 "대화"). */
export function captureSourceLine(c: CaptureRepairItem["capture"]): string {
  const where = c.surface ? `${CAPTURE_SURFACE_LABEL[c.surface]} 대화` : "대화";
  return [where, fmtAbs(new Date(c.capturedAt)), c.topic ? `주제 ${c.topic}` : ""].filter((s) => s !== "").join(" · ");
}

async function post(url: string, body: Record<string, unknown>, summary: string): Promise<StageResult> {
  const r = await apiCall(url, "POST", body);
  if (!r.ok) return { ok: false, error: r.status === 0 ? "보내지 못했습니다 — 연결을 확인하세요" : r.error };
  return { ok: true, summary };
}

/** [포착 재시도] 요청 — 배선 테스트가 요청 모양을 핀하려고 내보낸다. */
export function retryCapture(it: CaptureRepairItem, arxivId: string): Promise<StageResult> {
  return post(`/api/capture/${it.capture.id}/retry`, { arxivId }, `${short(it.capture.refRaw)} — arXiv ${arxivId}로 포착`);
}

export function ignoreCapture(it: CaptureRepairItem): Promise<StageResult> {
  return post(`/api/capture/${it.capture.id}/undo`, {}, `${short(it.capture.refRaw)} — 무시`);
}

export function CaptureEvidence({ item: it, decide, registerLocal }: EvidenceProps<CaptureRepairItem>) {
  const [arxivId, setArxivId] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const live = useRef({ decide, arxivId });
  useEffect(() => { live.current = { decide, arxivId }; });
  useEffect(() => registerLocal(LOCAL_RETRY, () => {
    const v = live.current.arxivId.trim();
    if (v === "") inputRef.current?.focus(); // 빈 칸으로는 보내지 않는다 — 칸으로 데려간다
    else live.current.decide(retryCapture(it, v));
  }), [registerLocal, it]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = arxivId.trim();
    if (v !== "") decide(retryCapture(it, v));
  };
  const c = it.capture;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
      <p style={{ margin: 0, fontSize: FS[1], lineHeight: 1.4, overflowWrap: "anywhere" }}>{c.refRaw}</p>
      <p style={mutedLine}>이유: {c.why}</p>
      <p style={mutedLine}>
        {captureSourceLine(c)}
        {/* ref 단위(일지 2묶음 F): 같은 ref를 다른 대화가 다시 포착했으면 카드는 한 장 — 몇 번 포착했는지만 덧붙인다(처리는 전부에). */}
        {c.repeats >= 2 && <span title={`마지막 포착 ${fmtAbs(new Date(c.lastCapturedAt))}`}> · {c.repeats}번 포착</span>}
      </p>
      <a href={arxivSearchHref(c.refRaw)} target="_blank" rel="noreferrer" style={{ ...mutedLine, color: "var(--link)" }}>
        arXiv에서 찾기 →
      </a>
      <form onSubmit={submit} style={row}>
        <span style={fieldLabel}>arXiv ID</span>
        <input
          ref={inputRef} value={arxivId} onChange={(e) => setArxivId(e.target.value)}
          placeholder="arXiv ID (예: 2401.00001)" aria-label="대화 포착 arXiv ID" style={field}
        />
      </form>
    </div>
  );
}

export function captureActions(it: CaptureRepairItem): StageAction[] {
  return [
    {
      label: "포착 재시도",
      title: "아래 칸의 arXiv ID로 서재에 넣는다 — 대화의 이유가 그 논문의 '왜 보는가'에 붙는다",
      irreversible: true,
      local: LOCAL_RETRY,
    },
    { label: "무시", title: "이 포착을 인박스에서 내린다(원장에 무시 시각을 남긴다)", irreversible: true, run: () => ignoreCapture(it) },
  ];
}

export const captureLabel = (it: CaptureRepairItem): string => short(it.capture.refRaw);
