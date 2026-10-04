"use client";

/**
 * 출처 확정 흐름 카드(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 venue 행) — 무대 계약(stage-contract.ts)만 지킨다.
 * 근거·확인 단계는 구 /venues/confirm 덱(07-20 — 그 화면은 이 흐름으로 redirect)의 ConfirmCard·ConfirmStep에서 옮겼다.
 *
 * 질문 "이 논문은 어디에 실렸나?" — 근거: 제목(논문 페이지) · 원문 출처 문자열 · 제안마다 일치 종류(정확·접두·토큰).
 * 행동(전부 local — 바로 확정하지 않는다, 07-20 "특히 토큰 일치는 약한 매칭 오확정 방지"):
 *   1~3 제안(있는 만큼) → 연도 확인 단계 · 마지막 "목록·새 출처" → 기존 출처 select / 새 출처(약칭·종류) → 연도 확인 단계.
 *   확인 단계의 [확정](Enter)이 POST /api/venues/assign(assignVenueByUser — user 소스, 지도 즉시 반영)을 decide()로 보고한다.
 * 연도 = 게재 연도(venueYear — 그 학회 몇 년 회차, 발표 연도와 다를 수 있다). 발표 연도는 자리 힌트로만, 빈칸이면 연도 없이.
 * 되돌리기 = POST /api/venues/unassign(사용자 지정만 해제 — 미연결로. 이번 지정이 새로 만든 출처면 createdVenueId를 실어 빈 출처 행도 지운다).
 *
 * 행동 → 카드 안 단계: 행동은 전부 local(계약 registerLocal) — 제안마다 `suggest:<venueId>`(그 제안으로 확인 단계 열기), 마지막
 * `list`(확인 단계를 닫고 목록 select에 포커스). 처리기는 Evidence가 마운트 동안 등록한다(확인 단계 상태가 Evidence에 있다).
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { apiCall } from "@/app/api-call";
import type { VenueItem } from "@/inbox/load-venue"; // 타입만(로더는 서버 모듈)
import type { VenueSuggestion } from "@/ops/venue-confirm";
import { BAR_W, CHIP_MIN_H, FS, FS_BADGE, GAP, RADIUS } from "@/app/home/home-scale";
import type { EvidenceProps, StageAction, StageResult, StreamCard, UndoResult } from "./stage-contract";
import { actionButton, mutedLine } from "./stage-parts";
import { confirmStepKey } from "./confirm-keys";

type AssignBody = { venueId?: string; create?: { shortName: string; kind?: string } };
type Pending = { body: AssignBody; label: string };

export const MATCH_LABEL: Record<VenueSuggestion["match"], string> = { exact: "정확 일치", prefix: "접두 일치", token: "토큰 일치" };
/** 행동 줄에 서는 제안 수 — 4번은 "목록·새 출처"(무대 행동 상한 4). */
const MAX_SUGGESTIONS = 3;

const fieldLabel = { fontSize: FS_BADGE, color: "var(--muted)" } as const;
const field = {
  height: CHIP_MIN_H, padding: `0 ${GAP.inner}px`, borderRadius: RADIUS, fontSize: FS[0], fontFamily: "inherit",
  border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)",
} as const;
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
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, paddingLeft: GAP.inner, borderLeft: `${BAR_W}px solid var(--accent-gold)` }}>
      <p style={{ margin: 0, fontSize: FS[0] }}>
        이 논문의 출처를 <strong>{pending.label}{y != null ? ` ${y}` : ""}</strong>(으)로 확정할까요?
      </p>
      <label style={row}>
        <span style={fieldLabel}>게재 연도</span>
        <input
          value={year}
          onChange={(e) => setYear(e.target.value)}
          placeholder={it.pubYear != null ? `${it.pubYear} (발표 연도·확인 요)` : "선택(빈칸이면 연도 없이)"}
          title="그 학회/저널의 게재 회차 연도(발표 연도와 다를 수 있음). 빈칸이면 연도 없이 확정."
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

/** 지정 POST → 무대 결정 보고. 되돌리기 = 사용자 지정 해제(미연결로) — 이번 지정이 출처를 새로 만들었으면(응답 createdVenue)
 *  그 id를 함께 보내 해제 뒤 빈 출처 행도 지운다(unassignVenueByUser). 테스트가 요청 배선을 핀하려고 내보낸다. */
export async function assign(it: Pick<VenueItem, "paperId" | "title">, p: Pending, year: number | null): Promise<StageResult> {
  const r = await apiCall<{ venueId?: string; createdVenue?: boolean }>("/api/venues/assign", "POST", { paperId: it.paperId, ...p.body, year: year ?? undefined });
  if (!r.ok) return { ok: false, error: r.error };
  const createdVenueId = r.data?.createdVenue === true && typeof r.data.venueId === "string" ? r.data.venueId : undefined;
  return {
    ok: true,
    summary: `${short(it.title ?? "(제목 없음)")} → ${p.label}${year != null ? ` ${year}` : ""}`,
    undo: async (): Promise<UndoResult> => {
      const u = await apiCall("/api/venues/unassign", "POST", createdVenueId ? { paperId: it.paperId, createdVenueId } : { paperId: it.paperId });
      return u.ok ? { ok: true } : { ok: false, error: u.error };
    },
  };
}

function VenueEvidence({ item: it, from, decide, registerLocal }: EvidenceProps<VenueItem>) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [pick, setPick] = useState("");
  const [newName, setNewName] = useState("");
  const [kind, setKind] = useState("conference");
  const [focusPick, setFocusPick] = useState(0);
  const pickRef = useRef<HTMLSelectElement | null>(null);

  const suggestions = it.suggestions.slice(0, MAX_SUGGESTIONS);
  // local 행동 처리기(계약 registerLocal) — 제안 → 확인 단계, 목록 → select 포커스. 카드가 바뀌면 Evidence째 다시 마운트된다.
  useEffect(() => {
    const offs = suggestions.map((s) => registerLocal(suggestKey(s.venueId), () => setPending({ body: { venueId: s.venueId }, label: s.shortName })));
    offs.push(registerLocal(LIST_KEY, () => { setPending(null); setFocusPick((n) => n + 1); }));
    return () => { for (const off of offs) off(); };
  }, [registerLocal, it.suggestions]); // suggestions는 it.suggestions에서 파생(같은 카드 안에서 바뀌지 않는다)
  useEffect(() => { if (focusPick > 0) pickRef.current?.focus(); }, [focusPick]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, fontSize: FS[0], lineHeight: 1.5 }}>
      <Link href={withFrom(`/papers/${it.paperId}`, from)} style={{ color: "var(--text)", fontWeight: 700, textDecoration: "none", fontSize: FS[1] }}>
        {it.title ?? "(제목 없음)"}
      </Link>
      {it.venueText && it.scope === "unlinked" ? (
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

function actions(it: VenueItem): StageAction[] {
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
  idOf: (it) => it.paperId,
  label: (it) => short(it.title ?? "(제목 없음)"),
  // 꼬리표는 인용 중요도 카드와 같은 말 — 무엇의 선택 목록인지는 카드 위 줄(page.tsx venueOptionalLabel)이 말한다.
  tag: (it) => (it.scope === "arxiv" ? "선택(대기 수에 넣지 않음)" : null),
  optional: (it) => it.scope === "arxiv",
  actions,
  Evidence: VenueEvidence,
};
