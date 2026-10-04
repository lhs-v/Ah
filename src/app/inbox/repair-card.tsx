"use client";

/**
 * 수집 복구·메타 확인 흐름 카드(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 repair 행) — 무대 계약(stage-contract.ts)만 지킨다.
 * 근거 표시부는 여정 카드(app/journey/meta-card.tsx MetaEvidence · repair-card.tsx RepairEvidence)를 그대로 쓴다 — 논문 페이지의
 * collapsed JourneyCard·Home 정리 블록과 같은 컴포넌트(구 /inbox 여정 큐 목록·한 편 모드는 이 무대로 대체됐다).
 *
 *   메타 확인(confirm_meta) — "이 서지가 이 PDF의 논문인가?"(STREAM_META.repair.question)
 *     1 맞음 → POST /api/papers/[id]/meta-confirm. 되돌리기 = 같은 API { undo: true }(확인 시각 비움).
 *     2 다른 논문 → local(arXiv ID 입력칸 포커스) → 제출이 POST /api/papers/[id]/retry { arxivId, override: true }를 decide()로.
 *       재해소를 다시 돌리므로 되돌릴 수 없음.
 *   복구(repair) — "왜 못 들어왔나?" 근거 = 멈춘 사유(메타 미해소·실패 + 본문 유무 + 실패 단계·오류). 갈래는 repairMode
 *   (src/journey/repair-mode.ts — 여정 RepairCard와 한 벌, 서버 retry가 실제로 하는 일에 맞춘다):
 *     실패(failed)               1 다시 시도(run — POST retry {}: 서버가 실패한 잡을 다시 돌린다, arXiv ID는 쓰지 않아 입력칸 없음) ·
 *                                2 PDF 올리기. 본문 유무와 무관(fetch_pdf 실패도 재시도가 된다).
 *     메타 미해소 ∧ 본문 있음      1 다시 시도(local — 입력칸의 arXiv ID로, 비었으면 제목 재검색 POST retry를 decide()로) · 2 PDF 올리기.
 *     본문 없음 ∧ 실패 아님        1 PDF 올리기뿐(재해소로는 본문이 생기지 않는다 — retry는 실패 잡이 없어 404).
 *     PDF 올리기 = local(파일 선택 열기) → 고른 파일이 POST /api/papers/[id]/attach를 decide()로. 전부 되돌릴 수 없음.
 *   local 행동은 전부 계약 registerLocal로 — Evidence가 입력칸·파일 선택 ref와 입력값에 닿는 처리기를 등록한다.
 *
 * 카드 id = 단계:논문 — 재시도 뒤 같은 논문이 다음 단계(메타 확인)로 전진하면 새 카드로 다시 선다(숨김은 이전 단계 카드만).
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { withFrom } from "@/app/nav-back";
import { apiCall } from "@/app/api-call";
import { fmtYmd } from "@/app/format-time";
import { MetaEvidence } from "@/app/journey/meta-card";
import { RepairEvidence } from "@/app/journey/repair-card";
import { STAGE_LABEL } from "@/app/journey/card-style";
import { repairMode } from "@/journey/repair-mode";
import { ingestStepLabel } from "@/ingest/step-labels";
import type { RepairItem, RepairDeck } from "@/inbox/load-repair"; // 타입만(로더는 서버 모듈)
import { STREAM_META } from "@/inbox/streams";
import { CHIP_MIN_H, FS, FS_BADGE, GAP, RADIUS } from "@/app/home/home-scale";
import type { EvidenceProps, StageAction, StageResult, StreamCard, UndoResult } from "./stage-contract";
import { actionButton, mutedLine } from "./stage-parts";

export const REPAIR_QUESTION = "왜 못 들어왔나?";

const fieldLabel = { fontSize: FS_BADGE, color: "var(--muted)" } as const;
const field = {
  height: CHIP_MIN_H, padding: `0 ${GAP.inner}px`, borderRadius: RADIUS, fontSize: FS[0], fontFamily: "inherit",
  border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)",
} as const;
const row = { display: "flex", gap: GAP.inner, alignItems: "center", flexWrap: "wrap" } as const;

/** local 행동 키(계약 registerLocal) — Evidence가 입력칸·파일 선택·입력값 제출 처리기를 등록한다. */
const LOCAL = { other: "other-paper", pickFile: "pick-file", retry: "retry" } as const;
const short = (t: string | null, n = 40) => { const s = t ?? "(제목 없음)"; return s.length > n ? `${s.slice(0, n)}…` : s; };

/** POST → 결정 보고(연결 끊김은 status 0 — 서버 문구 대신 그렇게 적는다). */
async function post(url: string, body: Record<string, unknown> | FormData, summary: string, undo?: () => Promise<UndoResult>): Promise<StageResult> {
  const r = await apiCall(url, "POST", body);
  if (!r.ok) return { ok: false, error: r.status === 0 ? "보내지 못했습니다 — 연결을 확인하세요" : r.error };
  return undo ? { ok: true, summary, undo } : { ok: true, summary };
}

function confirmMeta(it: RepairItem): Promise<StageResult> {
  const id = it.paper.id;
  return post(`/api/papers/${id}/meta-confirm`, {}, `${short(it.paper.title)} — 메타 맞음`, async () => {
    const u = await apiCall(`/api/papers/${id}/meta-confirm`, "POST", { undo: true });
    return u.ok ? { ok: true } : { ok: false, error: u.error };
  });
}

/** retry POST → 결정 보고. local 처리기(다른 논문·다시 시도)가 부른다 — 테스트가 요청 배선을 핀하려고 내보낸다. */
export function retry(it: RepairItem, arxivId: string, override: boolean): Promise<StageResult> {
  const how = arxivId ? `arXiv ${arxivId}로` : "제목으로";
  const what = override ? `다른 논문 — ${how} 다시 찾기` : `다시 시도(${how})`;
  return post(`/api/papers/${it.paper.id}/retry`, arxivId ? (override ? { arxivId, override: true } : { arxivId }) : {}, `${short(it.paper.title)} — ${what}`);
}

/** 실패 논문 재시도 — 서버가 실패한 잡을 다시 돌린다(본문 없음). */
function rerunFailed(it: Extract<RepairItem, { stage: "repair" }>): Promise<StageResult> {
  const step = it.paper.failure ? `실패한 단계 ${ingestStepLabel(it.paper.failure.step)}` : "실패한 잡";
  return post(`/api/papers/${it.paper.id}/retry`, {}, `${short(it.paper.title)} — 다시 시도(${step})`);
}

function upload(it: RepairItem, file: File): Promise<StageResult> {
  const form = new FormData();
  form.append("file", file);
  return post(`/api/papers/${it.paper.id}/attach`, form, `${short(it.paper.title)} — PDF 올림(${file.name})`);
}

function RepairEvidenceCard({ item: it, from, decide, registerLocal }: EvidenceProps<RepairItem>) {
  const [arxivId, setArxivId] = useState(it.stage === "confirm_meta" ? (it.paper.arxivId ?? "") : "");
  const arxivRef = useRef<HTMLInputElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  // local 행동 처리기 — 다른 논문(입력칸 포커스) · PDF 올리기(파일 선택 열기) · 다시 시도(지금 입력값으로 제출 — decide는 동기로).
  // 처리기는 카드마다 한 번 등록하고, 입력값·decide는 최신 값을 ref로 읽는다.
  const live = useRef({ decide, arxivId });
  useEffect(() => { live.current = { decide, arxivId }; });
  useEffect(() => {
    const offs = [
      registerLocal(LOCAL.other, () => arxivRef.current?.focus()),
      registerLocal(LOCAL.pickFile, () => fileRef.current?.click()),
      registerLocal(LOCAL.retry, () => live.current.decide(retry(it, live.current.arxivId.trim(), false))),
    ];
    return () => { for (const off of offs) off(); };
  }, [registerLocal, it]);
  const submitOther = (e: FormEvent) => {
    e.preventDefault();
    const v = arxivId.trim();
    if (v) decide(retry(it, v, true));
  };
  const submitRetry = (e: FormEvent) => {
    e.preventDefault();
    decide(retry(it, arxivId.trim(), false));
  };
  const fileInput = (
    <input
      ref={fileRef}
      type="file"
      accept="application/pdf,.pdf"
      aria-label="PDF 파일 선택"
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = ""; // 실패 뒤 같은 파일을 다시 고를 수 있게(값이 같으면 change가 안 난다)
        if (f) decide(upload(it, f));
      }}
      style={{ display: "none" }}
    />
  );
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
      <Link href={withFrom(`/papers/${encodeURIComponent(it.paper.id)}`, from)} style={{ ...mutedLine, color: "var(--link)" }}>
        논문 페이지 →
      </Link>
      {it.stage === "confirm_meta" ? (
        <>
          <div><MetaEvidence paper={it.paper} /></div>
          <form onSubmit={submitOther} style={row}>
            <span style={fieldLabel}>다른 논문이면 맞는 arXiv ID</span>
            <input ref={arxivRef} value={arxivId} onChange={(e) => setArxivId(e.target.value)} placeholder="올바른 arXiv ID" aria-label="올바른 arXiv ID" style={field} />
            <button type="submit" disabled={arxivId.trim() === ""} style={{ ...actionButton(false), color: arxivId.trim() ? "var(--text)" : "var(--muted)" }}>
              이 ID로 다시 찾기
            </button>
          </form>
        </>
      ) : (
        <>
          <div><RepairEvidence paper={it.paper} /></div>
          {repairMode(it.paper) === "resolve_meta" && (
            <form onSubmit={submitRetry} style={row}>
              <span style={fieldLabel}>arXiv ID(선택 — 비우면 제목으로 다시 찾는다)</span>
              <input ref={arxivRef} value={arxivId} onChange={(e) => setArxivId(e.target.value)} placeholder="arXiv ID (예: 2401.00001)" aria-label="arXiv ID 수동 입력" style={field} />
            </form>
          )}
          {fileInput}
        </>
      )}
    </div>
  );
}

function actions(it: RepairItem): StageAction[] {
  const pickFile: StageAction = {
    label: "PDF 올리기",
    title: "PDF 파일을 골라 이 논문에 붙인다 — 본문 추출부터 다시 돈다",
    irreversible: true,
    local: LOCAL.pickFile,
  };
  if (it.stage === "confirm_meta") {
    return [
      { label: "맞음", title: "붙은 서지가 이 PDF의 논문이다 — 확인 시각을 남긴다(되돌릴 수 있음)", run: () => confirmMeta(it) },
      {
        label: "다른 논문",
        title: "아래 입력칸에 맞는 arXiv ID를 넣고 Enter — 그 ID로 서지를 다시 찾는다",
        irreversible: true,
        local: LOCAL.other,
      },
    ];
  }
  const mode = repairMode(it.paper);
  if (mode === "upload_only") return [pickFile];
  if (mode === "rerun_failed") {
    return [
      {
        label: "다시 시도",
        title: "실패한 단계를 다시 돌린다(서버가 실패한 잡을 재실행 — arXiv ID는 쓰지 않는다)",
        irreversible: true,
        run: () => rerunFailed(it),
      },
      pickFile,
    ];
  }
  return [
    {
      label: "다시 시도",
      title: "아래에 arXiv ID를 넣었으면 그 ID로, 비었으면 제목으로 서지를 다시 찾는다",
      irreversible: true,
      local: LOCAL.retry, // 입력값이 Evidence 상태에 있다 — 처리기가 그 값으로 제출한다
    },
    pickFile,
  ];
}

export const repairCard: StreamCard<RepairItem> = {
  idOf: (it) => `${it.stage}:${it.paper.id}`,
  label: (it) => short(it.paper.title),
  question: (it) => (it.stage === "confirm_meta" ? STREAM_META.repair.question : REPAIR_QUESTION),
  tag: (it) => STAGE_LABEL[it.stage],
  actions,
  Evidence: RepairEvidenceCard,
};

/** 흡수 알림(absorbed_duplicate 미확인) — 판단이 아니라 알림이라 대기 수 밖. 카드 위 한 줄씩, [닫기] = POST events/ack. */
export function AbsorbedNotices({ notices }: { notices: RepairDeck["absorbedNotices"] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string[]>([]);
  if (notices.length === 0) return null;
  const ack = async (paperId: string, eventId: string) => {
    setBusy((xs) => [...xs, eventId]);
    setError(null);
    const r = await apiCall(`/api/papers/${paperId}/events/ack`, "POST", { eventId });
    setBusy((xs) => xs.filter((x) => x !== eventId));
    if (!r.ok) { setError(`닫지 못했습니다(${r.error})`); return; }
    router.refresh();
  };
  return (
    <section aria-label="흡수 알림" style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
      {notices.map((n) => (
        <p key={n.eventId} style={{ ...mutedLine, display: "flex", gap: GAP.inner, alignItems: "baseline", flexWrap: "wrap" }}>
          <span>같은 논문이 이미 있어 흡수했습니다 — {n.title ?? "(제목 없음)"}({fmtYmd(new Date(n.uploadedAt))} 업로드)</span>
          <button
            type="button"
            disabled={busy.includes(n.eventId)}
            onClick={() => void ack(n.paperId, n.eventId)}
            style={{ background: "none", border: 0, padding: 0, fontFamily: "inherit", fontSize: FS[0], color: "var(--link)", cursor: "pointer" }}
          >
            닫기
          </button>
        </p>
      ))}
      {error && <p role="alert" style={{ ...mutedLine, color: "var(--err)" }}>{error}</p>}
    </section>
  );
}
