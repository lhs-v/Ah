"use client";

/**
 * 출처 확정 흐름 카드(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 venue 행) — 무대 계약(stage-contract.ts)만 지킨다.
 * 근거·확인 단계는 구 /venues/confirm 덱(07-20 — 그 화면은 2026-10-05에 지웠다)의 ConfirmCard·ConfirmStep에서 옮겼다.
 *
 * 질문 "이 논문은 어디에 실렸나?" — 근거: 제목(논문 페이지) · 원문 출처 문자열 · 제안마다 일치 종류(정확·접두·토큰).
 * 행동(전부 local — 바로 확정하지 않는다, 07-20 "특히 토큰 일치는 약한 매칭 오확정 방지"):
 *   1~3 제안(있는 만큼) → 연도 확인 단계 · 마지막 "목록·새 출처" → 기존 출처 select / 새 출처(약칭·종류) → 연도 확인 단계.
 *   확인 단계의 [확정](Enter)이 POST /api/venues/assign(assignVenueByUser — user 소스, 지도 즉시 반영)을 decide()로 보고한다.
 * 연도 = 게재 연도(venueYear — 그 학회 몇 년 회차, 발표 연도와 다를 수 있다). 발표 연도는 자리 힌트로만, 빈칸이면 연도 없이.
 * 되돌리기 = POST /api/venues/unassign(사람·LLM 지정분만 해제 — 미연결로. 이번 지정이 새로 만든 출처면 createdVenueId를 실어 빈 출처 행도 지운다).
 * LLM 출처 확인(verify.venue — 스펙 §7): 대기·arXiv 카드에 LLM이 남긴 기록 한 줄(venueLlmNote — 못 정함의 사유·취소한 지정·
 *   판정 못 함·출처 없음(날짜)) + 근거 URL 링크. `?scope=llm` 카드(LLM이 최근 30일에 지정한 출처 — 선택)는 근거가 LLM 지정 한 줄이고
 *   행동은 [LLM 지정 취소] 하나(unassign — llm 원천도 풀고 overruled를 세운다). 최근 결정 줄의 [되돌리기]는 그 취소를 무르는 것 — 같은
 *   지정을 사람 지정으로 다시 낸다(해제가 그 지정이 만든 빈 출처를 지웠으면 같은 약칭·정식 이름·종류로 새로 만들어 — removedVenue).
 *   카드 id는 덱(scope) 접두 — 같은 흐름 키(venue)의 무대 숨김이 대기·arXiv·llm 덱 사이에서 겹치지 않게(취소한 논문이 대기 목록에서
 *   숨지 않는다 — 인용 카드의 `llm|` 접두와 같은 생각).
 *
 * 행동 → 카드 안 단계: 행동은 전부 local(계약 registerLocal) — 제안마다 `suggest:<venueId>`(그 제안으로 확인 단계 열기), 마지막
 * `list`(확인 단계를 닫고 목록 select에 포커스). 처리기는 Evidence가 마운트 동안 등록한다(확인 단계 상태가 Evidence에 있다).
 *
 * 실린 해 없는 논문(2026-11-19 — item.linked: 출처는 이어졌는데 실린 해를 LLM이 못 정함): 같은 카드에 질문 "X에 실린 해는?" · 근거 = 이어진
 * 출처(원문 출처 표기) · 확인 단계가 그 출처를 미리 고른 채 열려 있다(실린 해만 넣으면 된다 — 지정은 같은 POST /api/venues/assign, user 원천).
 * 행동 = 그 출처 · 목록·새 출처(출처가 틀렸을 때). 되돌리기는 지정 전 상태(그 출처 · 해 없음 · 그 원천)로 — unassign restore.
 * LLM 지정 목록의 "해만 채운" 지정(llm.yearOnly)은 "LLM이 실린 해를 채움"으로 읽고, 행동 [실린 해 취소]는 같은 unassign이 해만 거둔다.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { apiCall } from "@/app/api-call";
import type { VenueItem } from "@/inbox/load-venue"; // 타입만(로더는 서버 모듈)
import type { VenueSuggestion } from "@/ops/venue-confirm";
import { BAR_W, FS, FS_BADGE, GAP } from "@/app/home/home-scale";
import type { EvidenceProps, StageAction, StageResult, StreamCard, UndoResult } from "./stage-contract";
import { actionButton, field, mutedLine } from "./stage-parts";
import { confirmStepKey } from "./confirm-keys";
import { fmtYmd } from "@/app/format-time";
import { STREAM_META } from "@/inbox/streams";
import { eunneun, euro } from "@/lib/ko-particle";

type AssignBody = { venueId?: string; create?: { shortName: string; kind?: string } };
type Pending = { body: AssignBody; label: string };

/** 실린 해 없는 논문 카드인가(이어진 출처가 있다). */
const linkedOf = (it: Pick<VenueItem, "linked">) => it.linked ?? null;
/** 이어진 출처를 미리 고른 확인 단계. */
const linkedPending = (l: NonNullable<VenueItem["linked"]>): Pending => ({ body: { venueId: l.venueId }, label: l.shortName });

export const MATCH_LABEL: Record<VenueSuggestion["match"], string> = { exact: "정확 일치", prefix: "접두 일치", token: "토큰 일치" };
/** 행동 줄에 서는 제안 수 — 넷째 자리는 "목록·새 출처"(무대 행동 상한 4). */
const MAX_SUGGESTIONS = 3;

const fieldLabel = { fontSize: FS_BADGE, color: "var(--muted)" } as const;
const row = { display: "flex", gap: GAP.inner, alignItems: "center", flexWrap: "wrap" } as const;

/** local 행동 키 — 제안 하나로 확인 단계 열기 / 목록·새 출처로. */
const suggestKey = (venueId: string) => `suggest:${venueId}`;
const LIST_KEY = "list";

/** 확인 단계 — "○○로 확정?" + 게재 연도 + 확정/취소(구 ConfirmStep). 연도를 여기서 받아 선택부에서 빠뜨릴 위험을 없앤다(07-20). */
function ConfirmStep({ it, pending, onConfirm, onCancel }: {
  it: VenueItem; pending: Pending;
  onConfirm: (year: number | null) => void;
  onCancel: () => void;
}) {
  const [year, setYear] = useState("");
  const y = (() => { const n = parseInt(year, 10); return Number.isInteger(n) && n > 1900 && n < 2100 ? n : null; })();
  // 실린 해 카드(이어진 출처를 그대로 확정) — 물음이 해다: "X에 실린 해를 Y로". 빈칸이면 해 없이 출처만(사람의 결정 — 다시 묻지 않는다).
  const yearOnly = it.linked != null && pending.body.venueId === it.linked.venueId;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, paddingLeft: GAP.inner, borderLeft: `${BAR_W}px solid var(--accent-gold)` }}>
      <p style={{ margin: 0, fontSize: FS[0] }}>
        {yearOnly ? (
          y != null
            ? <>이 논문이 <strong>{pending.label}</strong>에 실린 해를 <strong>{y}</strong>{euro(String(y))} 확정할까요?</>
            : <>이 논문이 <strong>{pending.label}</strong>에 실린 해를 넣고 확정하세요(빈칸이면 해 없이 출처만 확정하고 다시 묻지 않습니다).</>
        ) : (
          <>이 논문의 출처를 <strong>{pending.label}{y != null ? ` ${y}` : ""}</strong>(으)로 확정할까요?</>
        )}
      </p>
      <label style={row}>
        <span style={fieldLabel}>실린 해</span>
        <input
          value={year}
          onChange={(e) => setYear(e.target.value)}
          placeholder={it.pubYear != null ? `${it.pubYear} (발표 연도·확인 요)` : "선택(빈칸이면 연도 없이)"}
          title="그 학회·저널의 몇 년 회차·호에 실렸나(arXiv에 올라온 해와 다를 수 있다 — 학회는 다음 해인 일이 흔하다). 빈칸이면 해 없이 확정."
          aria-label="실린 해"
          style={field}
          autoFocus
          onKeyDown={(e) => {
            const k = confirmStepKey(e.key, e.nativeEvent.isComposing, e.repeat); // 자동 반복은 무시(누르고 있는 Enter로 확정 안 됨)
            if (!k) return;
            e.preventDefault();
            if (k === "confirm") onConfirm(y);
            else onCancel();
          }}
        />
      </label>
      <div style={row}>
        <button type="button" onClick={() => onConfirm(y)} style={actionButton(false)}>확정 (Enter)</button>
        <button type="button" onClick={onCancel} style={{ ...actionButton(false), color: "var(--muted)" }}>취소 (Esc)</button>
      </div>
    </div>
  );
}

const short = (t: string, n = 40) => (t.length > n ? `${t.slice(0, n)}…` : t);

/** LLM이 지정한 출처 표시("ICML 2023 oral") — scope=llm 카드. */
const assignedLabel = (a: NonNullable<VenueItem["assigned"]>) => [a.shortName, a.year, a.note].filter((x) => x != null && x !== "").join(" ");

/**
 * LLM 출처 확인(verify.venue — 스펙 §7)이 이 논문에 남긴 기록 한 줄. 없으면 null. 근거 URL은 카드가 줄 옆에 링크로 단다.
 *   llm 카드: 지정한 출처와 사유.
 *   대기 카드(unlinked): 사람 차례가 된 이유 — 사람이 LLM 지정을 되돌림 · 못 정함 · 출처를 못 찾음(원문 표기와 어긋남) · 답을 못 읽음.
 *   선택 카드(arxiv): "LLM 확인: 출처 없음(YYYY-MM-DD)" · 못 정함(날짜) — 사유는 줄의 title. (화면 용어는 "출처" 한 낱말 — 감사 B5 A98.)
 *     뒤에 재확인 한 마디(llm.recheckNote — "재확인 중단 — …"·"재확인 안 함 — …"·"다음 재확인 YYYY-MM-DD쯤")를 붙인다.
 */
export function venueLlmNote(it: VenueItem): string | null {
  const llm = it.llm;
  if (!llm) return null;
  const reason = llm.reason ? ` — ${llm.reason}` : "";
  const day = llm.at ? fmtYmd(new Date(llm.at)) : null;
  if (it.scope === "llm") {
    if (!it.assigned) return null;
    return llm.yearOnly ? `LLM이 실린 해를 채움: ${assignedLabel(it.assigned)}${reason}` : `LLM 지정: ${assignedLabel(it.assigned)}${reason}`;
  }
  if (it.scope === "arxiv") {
    // 재확인 한 마디(로더가 실어 내린 문자열 — 중단 사유 또는 다음 재확인 날짜, src/ops/venue-awaiting.ts venueRecheckNote).
    const recheck = llm.recheckNote ? ` · ${llm.recheckNote}` : "";
    if (llm.verdict === "unpublished") return `LLM 확인: 출처 없음${day ? `(${day})` : ""}${recheck}`;
    if (llm.verdict === "unsure") return `LLM이 못 정함${day ? `(${day})` : ""}${recheck}`;
    if (llm.overruled) return "LLM 지정을 되돌린 논문 — LLM은 다시 묻지 않는다";
    return null;
  }
  if (llm.overruled) return "LLM 지정을 되돌린 논문 — LLM은 다시 묻지 않는다";
  if (llm.verdict === "unsure") return `LLM이 못 정함${reason}`;
  if (llm.verdict === "unpublished") return `LLM이 출처를 찾지 못함(원문 출처 표기와 어긋남)${reason}`;
  if (llm.verdict == null && llm.attempts > 0) return `LLM이 판정하지 못했다(시도 ${llm.attempts}회)`;
  return null;
}

/** LLM 기록 한 줄 + 근거 URL 링크(있으면). */
function LlmLine({ it }: { it: VenueItem }) {
  const note = venueLlmNote(it);
  if (!note) return null;
  const url = it.llm?.url;
  return (
    <p style={{ ...mutedLine, color: "var(--text)" }} title={it.scope === "arxiv" ? (it.llm?.reason ?? undefined) : undefined}>
      {note}
      {url && (
        <>
          {" · "}
          <a href={url} target="_blank" rel="noreferrer" style={{ color: "var(--link)" }}>근거 ↗</a>
        </>
      )}
    </p>
  );
}

/** 해제 응답의 지운 출처(unassign — 그 지정이 만든 빈 출처 행을 지웠을 때만). */
type RemovedVenue = { shortName: string; fullName: string; kind: string };

/** LLM 지정 취소(scope=llm 카드의 유일한 행동) — 기존 unassign(llm 원천도 푼다 — overruled가 서 사람 대기로). 최근 결정 줄의
 *  되돌리기 = 같은 출처·연도·비고를 사람 지정으로 다시 낸다(그 지정은 user 원천이라 LLM 목록에는 다시 서지 않는다). 해제가 그 지정이
 *  만든 빈 출처 행을 지웠으면(응답 removedVenue) 지운 id를 다시 보내면 FK 오류라, 같은 약칭·정식 이름·종류로 새로 만들어 지정한다.
 *  테스트가 요청 배선을 핀하려고 내보낸다. */
export async function undoLlm(it: Pick<VenueItem, "paperId" | "title" | "assigned"> & { llm?: VenueItem["llm"] }): Promise<StageResult> {
  const a = it.assigned;
  const r = await apiCall<{ removedVenue?: RemovedVenue | null }>("/api/venues/unassign", "POST", { paperId: it.paperId });
  if (!r.ok) return { ok: false, error: r.error };
  const removed = r.data?.removedVenue ?? null;
  return {
    ok: true,
    // 해만 채운 지정의 취소는 해만 거둔다(출처는 지정 전 그대로 — unassign이 venue_check.prior로 되돌린다).
    summary: it.llm?.yearOnly
      ? `${short(it.title ?? "(제목 없음)")} · LLM이 채운 실린 해 취소(출처 ${a ? `${a.shortName}${eunneun(a.shortName)}` : "는"} 그대로)`
      : `${short(it.title ?? "(제목 없음)")} · LLM 지정 취소(출처 확정으로)`,
    undo: a
      ? async (): Promise<UndoResult> => {
          const target = removed
            ? { create: { shortName: removed.shortName, fullName: removed.fullName, kind: removed.kind } }
            : { venueId: a.venueId };
          const u = await apiCall("/api/venues/assign", "POST", {
            paperId: it.paperId, ...target, year: a.year ?? undefined, note: a.note ?? undefined,
          });
          return u.ok ? { ok: true } : { ok: false, error: u.error };
        }
      : undefined,
  };
}

/** 지정 POST → 무대 결정 보고. 되돌리기 = 사용자 지정 해제(미연결로) — 이번 지정이 출처를 새로 만들었으면(응답 createdVenue)
 *  그 id를 함께 보내 해제 뒤 빈 출처 행도 지운다(unassignVenueByUser). 실린 해 없는 논문(it.linked)의 되돌리기는 미연결이 아니라 지정 전
 *  상태(그 출처 · 해 없음 · 그 원천·비고 — restore)로. 테스트가 요청 배선을 핀하려고 내보낸다. */
export async function assign(it: Pick<VenueItem, "paperId" | "title" | "linked">, p: Pending, year: number | null): Promise<StageResult> {
  const r = await apiCall<{ venueId?: string; createdVenue?: boolean }>("/api/venues/assign", "POST", { paperId: it.paperId, ...p.body, year: year ?? undefined });
  if (!r.ok) return { ok: false, error: r.error };
  const createdVenueId = r.data?.createdVenue === true && typeof r.data.venueId === "string" ? r.data.venueId : undefined;
  const l = linkedOf(it);
  // 지정 전 원천이 기계 원천(seed·s2·llm — 실린 해 물음의 대상)일 때만 그 상태로 — 아니면 종전처럼 미연결로(서버가 같은 셋만 받는다).
  const restore = l && (l.source === "seed" || l.source === "s2" || l.source === "llm") ? { venueId: l.venueId, source: l.source, note: l.note } : undefined;
  return {
    ok: true,
    summary: `${short(it.title ?? "(제목 없음)")} → ${p.label}${year != null ? ` ${year}` : ""}`,
    undo: async (): Promise<UndoResult> => {
      const u = await apiCall("/api/venues/unassign", "POST", {
        paperId: it.paperId, ...(createdVenueId ? { createdVenueId } : {}), ...(restore ? { restore } : {}),
      });
      return u.ok ? { ok: true } : { ok: false, error: u.error };
    },
  };
}

function VenueEvidence({ item: it, from, decide, registerLocal }: EvidenceProps<VenueItem>) {
  const linked = linkedOf(it);
  // 실린 해 없는 논문은 이어진 출처를 미리 고른 확인 단계로 연다(실린 해만 넣으면 된다).
  const [pending, setPending] = useState<Pending | null>(linked ? linkedPending(linked) : null);
  const [pick, setPick] = useState("");
  const [newName, setNewName] = useState("");
  const [kind, setKind] = useState("conference");
  const [focusPick, setFocusPick] = useState(0);
  const pickRef = useRef<HTMLSelectElement | null>(null);

  const suggestions = it.suggestions.slice(0, MAX_SUGGESTIONS);
  // local 행동 처리기(계약 registerLocal) — 제안 → 확인 단계, 목록 → select 포커스. 카드가 바뀌면 Evidence째 다시 마운트된다.
  useEffect(() => {
    const offs = suggestions.map((s) => registerLocal(suggestKey(s.venueId), () => setPending({ body: { venueId: s.venueId }, label: s.shortName })));
    if (linked) offs.push(registerLocal(suggestKey(linked.venueId), () => setPending(linkedPending(linked))));
    offs.push(registerLocal(LIST_KEY, () => { setPending(null); setFocusPick((n) => n + 1); }));
    return () => { for (const off of offs) off(); };
  }, [registerLocal, it.suggestions, it.linked]); // suggestions·linked는 카드에서 파생(같은 카드 안에서 바뀌지 않는다)
  useEffect(() => { if (focusPick > 0) pickRef.current?.focus(); }, [focusPick]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, fontSize: FS[0], lineHeight: 1.5 }}>
      <Link href={withFrom(`/papers/${it.paperId}`, from)} style={{ color: "var(--text)", fontWeight: 700, textDecoration: "none", fontSize: FS[1] }}>
        {it.title ?? "(제목 없음)"}
      </Link>
      <LlmLine it={it} />
      {linked ? (
        <p style={{ margin: 0 }}>
          <span style={fieldLabel}>출처 </span>
          <strong style={{ borderLeft: `${BAR_W}px solid var(--border)`, paddingLeft: GAP.inner }}>{linked.shortName}</strong>
          <span style={{ color: "var(--muted)" }}>
            {linked.fullName !== linked.shortName ? ` ${linked.fullName}` : ""} · 실린 해 모름{it.venueText ? ` · 원문 출처 "${it.venueText}"` : ""}
          </span>
        </p>
      ) : it.venueText && it.scope === "unlinked" ? (
        <p style={{ margin: 0 }}>
          <span style={fieldLabel}>원문 출처 </span>
          <strong style={{ borderLeft: `${BAR_W}px solid var(--border)`, paddingLeft: GAP.inner }}>{it.venueText}</strong>
        </p>
      ) : (
        <p style={mutedLine}>
          출처 정보 없음{it.venueText ? `(원문 "${it.venueText}" — 출처 표기가 아니다)` : ""} — 실제로 어딘가에 실렸다면 아래에서
          고르거나 새로 만들어 확정하세요. 자동 제안은 없습니다(원문이 출처 표기가 아니므로).
        </p>
      )}
      {suggestions.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
          <span style={fieldLabel}>제안 — 원문과 기존 출처의 일치</span>
          <ol style={{ margin: 0, paddingLeft: GAP.block }}>
            {suggestions.map((s) => (
              <li key={s.venueId}>
                <strong>{s.shortName}</strong> <span style={{ color: "var(--muted)" }}>{MATCH_LABEL[s.match]} ({s.slug})</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {pending ? (
        <ConfirmStep
          it={it}
          pending={pending}
          onCancel={() => setPending(null)}
          onConfirm={(year) => decide(assign(it, pending, year))}
        />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
          <div style={row}>
            <span style={fieldLabel}>기존 출처</span>
            <select ref={pickRef} aria-label="기존 출처 목록" value={pick} onChange={(e) => setPick(e.target.value)} style={field}>
              <option value="">목록에서 선택…</option>
              {it.allVenues.map((v) => <option key={v.venueId} value={v.venueId}>{v.shortName}</option>)}
            </select>
            <button
              type="button"
              disabled={!pick}
              onClick={() => {
                const v = it.allVenues.find((x) => x.venueId === pick);
                setPending({ body: { venueId: pick }, label: v?.shortName ?? "선택 출처" });
              }}
              style={{ ...actionButton(false), color: pick ? "var(--text)" : "var(--muted)" }}
            >
              선택 확정
            </button>
          </div>
          <div style={row}>
            <span style={fieldLabel}>새 출처</span>
            <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="약칭 (예: TMLR)" aria-label="새 출처 약칭" style={field} />
            <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="새 출처 종류" style={field}>
              <option value="conference">학회</option>
              <option value="journal">저널</option>
              <option value="workshop">워크숍</option>
              <option value="other">기타</option>
            </select>
            <button
              type="button"
              disabled={!newName.trim()}
              onClick={() => setPending({ body: { create: { shortName: newName.trim(), kind } }, label: newName.trim() })}
              style={{ ...actionButton(false), color: newName.trim() ? "var(--text)" : "var(--muted)" }}
            >
              생성·확정
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** scope=llm 카드의 근거 — 제목 · LLM 지정 한 줄(근거 URL) · 원문 출처 표기. 고르기 UI는 없다(행동은 LLM 지정 취소 하나). */
function LlmEvidence({ item: it, from }: EvidenceProps<VenueItem>) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, fontSize: FS[0], lineHeight: 1.5 }}>
      <Link href={withFrom(`/papers/${it.paperId}`, from)} style={{ color: "var(--text)", fontWeight: 700, textDecoration: "none", fontSize: FS[1] }}>
        {it.title ?? "(제목 없음)"}
      </Link>
      <LlmLine it={it} />
      <p style={mutedLine}>
        원문 출처 표기 {it.venueText ? <strong style={{ color: "var(--text)" }}>{it.venueText}</strong> : "없음"}
        {it.llm?.at ? ` · 확인 ${fmtYmd(new Date(it.llm.at))}` : ""}
      </p>
    </div>
  );
}

function actions(it: VenueItem): StageAction[] {
  if (it.scope === "llm") {
    if (it.llm?.yearOnly) {
      return [{
        label: "실린 해 취소",
        title: `실린 해만 지운다 — 출처 ${it.assigned ? `${it.assigned.shortName}${eunneun(it.assigned.shortName)}` : "는"} 그대로 두고, LLM은 이 논문의 실린 해를 다시 묻지 않고 출처 확정(사람)으로 보낸다`,
        run: () => undoLlm(it),
      }];
    }
    return [{ label: "LLM 지정 취소", title: "출처를 미연결로 — LLM은 이 논문을 다시 묻지 않고 출처 확정(사람)으로 보낸다", run: () => undoLlm(it) }];
  }
  const linked = linkedOf(it);
  if (linked) {
    return [
      { label: linked.shortName, title: `${linked.shortName}에 실린 해를 넣고 확정`, local: suggestKey(linked.venueId) },
      { label: "목록·새 출처", title: "출처가 틀렸으면 기존 출처 목록에서 고르거나 새 출처(약칭·종류)를 만들어 — 실린 해를 넣은 뒤 확정", local: LIST_KEY },
    ];
  }
  return [
    ...it.suggestions.slice(0, MAX_SUGGESTIONS).map((s): StageAction => ({
      label: s.shortName,
      title: `${MATCH_LABEL[s.match]} (${s.slug}) — 누르면 게재 연도를 확인한 뒤 확정`,
      local: suggestKey(s.venueId),
    })),
    {
      label: "목록·새 출처",
      title: "기존 출처 목록에서 고르거나 새 출처(약칭·종류)를 만들어 — 게재 연도를 확인한 뒤 확정",
      local: LIST_KEY,
    },
  ];
}

export const venueCard: StreamCard<VenueItem> = {
  // 덱(scope) 접두 — 머리 주석. 덱 안에서는 논문 한 편이 한 장이라 유일하고, 재조회 뒤에도 같다.
  idOf: (it) => `${it.scope}:${it.paperId}`,
  label: (it) => short(it.title ?? "(제목 없음)"),
  question: (it) => (it.scope === "llm" ? (it.llm?.yearOnly ? "LLM이 채운 실린 해가 맞는가?" : "LLM의 이 출처 지정이 맞는가?")
    : it.linked ? `이 논문이 ${it.linked.shortName}에 실린 해는?` : STREAM_META.venue.question),
  // 꼬리표는 인용 중요도 카드와 같은 말 — 무엇의 선택 목록인지는 카드 위 줄(page.tsx venueOptionalLabel·venueLlmCountLabel)이 말한다.
  tag: (it) => (it.scope === "arxiv" ? "선택(대기 수에 넣지 않음)" : it.scope === "llm" ? "LLM 지정 — 선택(대기 수에 넣지 않음)" : null),
  optional: (it) => it.scope !== "unlinked",
  actions,
  Evidence: (props) => (props.item.scope === "llm" ? <LlmEvidence {...props} /> : <VenueEvidence {...props} />),
};
