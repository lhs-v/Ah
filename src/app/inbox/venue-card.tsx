"use client";

/**
 * 출처 확정 흐름 카드(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 venue 행) — 무대 계약(stage-contract.ts)만 지킨다.
 * 근거·확인 단계는 구 /venues/confirm 덱(07-20 — 그 화면은 이 흐름으로 redirect)의 ConfirmCard·ConfirmStep에서 옮겼다.
 *
 * 질문 "이 논문은 어디에 실렸나?" — 근거: 제목(논문 페이지) · 원문 출처 문자열 · 제안마다 일치 종류(정확·접두·토큰).
 * 행동(전부 run() = "local" — 바로 확정하지 않는다, 07-20 "특히 토큰 일치는 약한 매칭 오확정 방지"):
 *   1~3 제안(있는 만큼) → 연도 확인 단계 · 마지막 "목록·새 출처" → 기존 출처 select / 새 출처(약칭·종류) → 연도 확인 단계.
 *   확인 단계의 [확정](Enter)이 POST /api/venues/assign(assignVenueByUser — user 소스, 지도 즉시 반영)을 decide()로 보고한다.
 * 연도 = 게재 연도(venueYear — 그 학회 몇 년 회차, 발표 연도와 다를 수 있다). 발표 연도는 자리 힌트로만, 빈칸이면 연도 없이.
 * 되돌리기 = POST /api/venues/unassign(사용자 지정만 해제 — 미연결로).
 *
 * 행동 → 카드 안 단계: 행동 목록(actions)은 무대가 부르고 확인 단계 상태는 Evidence가 갖는다. 둘을 잇는 것은 논문 id로 등록한
 * 여닫이(openers) — Evidence가 마운트 동안 등록하고, 행동의 run()이 그것을 부른다(무대에 카드는 한 장이라 등록도 한 장).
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

/** 행동 → Evidence 여닫이(논문 id별). "list" = 확인 단계를 닫고 목록 select로. */
const openers = new Map<string, (next: Pending | "list") => void>();
const pickIdOf = (it: VenueItem) => `inbox-venue-pick-${it.paperId}`;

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
            const k = confirmStepKey(e.key, e.nativeEvent.isComposing);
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

/** 지정 POST → 무대 결정 보고. 되돌리기 = 사용자 지정 해제(미연결로). */
async function assign(it: VenueItem, p: Pending, year: number | null): Promise<StageResult> {
  const r = await apiCall("/api/venues/assign", "POST", { paperId: it.paperId, ...p.body, year: year ?? undefined });
  if (!r.ok) return { ok: false, error: r.error };
  return {
    ok: true,
    summary: `${short(it.title ?? "(제목 없음)")} → ${p.label}${year != null ? ` ${year}` : ""}`,
    undo: async (): Promise<UndoResult> => {
      const u = await apiCall("/api/venues/unassign", "POST", { paperId: it.paperId });
      return u.ok ? { ok: true } : { ok: false, error: u.error };
    },
  };
}

function VenueEvidence({ item: it, from, decide }: EvidenceProps<VenueItem>) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [pick, setPick] = useState("");
  const [newName, setNewName] = useState("");
  const [kind, setKind] = useState("conference");
  const [focusPick, setFocusPick] = useState(0);
  const pickRef = useRef<HTMLSelectElement | null>(null);

  useEffect(() => {
    openers.set(it.paperId, (next) => {
      if (next === "list") { setPending(null); setFocusPick((n) => n + 1); }
      else setPending(next);
    });
    return () => { openers.delete(it.paperId); };
  }, [it.paperId]);
  useEffect(() => { if (focusPick > 0) pickRef.current?.focus(); }, [focusPick]);

  const suggestions = it.suggestions.slice(0, MAX_SUGGESTIONS);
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
          출처 정보 없음(arXiv{it.venueText ? ` — 원문 "${it.venueText}"` : ""}) — 실제로 어딘가에 실렸다면 아래에서 고르거나 새로 만들어 확정하세요.
          자동 제안은 없습니다(원문이 출처 표기가 아니므로).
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
            <select id={pickIdOf(it)} ref={pickRef} value={pick} onChange={(e) => setPick(e.target.value)} style={field}>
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
  const open = (next: Pending | "list"): "local" => {
    openers.get(it.paperId)?.(next);
    return "local";
  };
  return [
    ...it.suggestions.slice(0, MAX_SUGGESTIONS).map((s): StageAction => ({
      label: s.shortName,
      title: `${MATCH_LABEL[s.match]} (${s.slug}) — 누르면 게재 연도를 확인한 뒤 확정`,
      run: () => open({ body: { venueId: s.venueId }, label: s.shortName }),
    })),
    {
      label: "목록·새 출처",
      title: "기존 출처 목록에서 고르거나 새 출처(약칭·종류)를 만들어 — 게재 연도를 확인한 뒤 확정",
      run: () => open("list"),
    },
  ];
}

export const venueCard: StreamCard<VenueItem> = {
  idOf: (it) => it.paperId,
  tag: (it) => (it.scope === "arxiv" ? "게재처 없는 arXiv 논문 — 선택(대기 수에 넣지 않음)" : null),
  actions,
  Evidence: VenueEvidence,
};
