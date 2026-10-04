"use client";

/**
 * 소속 표기 흐름 카드(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 alias 행) — 무대 계약(stage-contract.ts)만 지킨다.
 * 질문 "이 표기는 어느 기관인가?" — 근거: 표기 · 층 · 자동 처리 시도 수 · 결정 시각 · 붙은 서재 논문(제목 3 + 나머지 수).
 * 행동은 /institutions 표기 표(alias-table.tsx)의 행 조작과 **같은 API·같은 클라 래퍼**(institution-client):
 *   1 기관 고르기(local — 재지정 폼의 기관 select에 포커스, 고른 뒤 [적용]) · 2 새 기관(local — 이름·상위 slug 칸을 연다, [적용]) —
 *     폼은 표와 같은 컴포넌트(alias-reassign-form.tsx), [적용]이 PATCH /api/institutions/aliases/[raw]를 decide()로 보고한다.
 *   3 기관 아님 — 같은 PATCH { institutionId: null }(원장 skip·user).
 *   4 다시 자동 처리 — POST /api/institutions/aliases/repromote(source='pending'·attempts 0 — 다음 승격 회차가 다시 묻는다).
 *     되돌릴 수 없다(기계 차례로 넘긴다).
 * 되돌리기: 재지정·기관 아님 → POST /api/institutions/aliases/[raw]/revert { revisionId }(그 결정의 원장 행 — 그 뒤에 다른
 *   결정이 있으면 409. 원장 evidence.prev로 직전 상태를 통째로 복원해 이 표기는 다시 인박스 대기가 된다. 그 재지정이 만든 새
 *   기관이 비면 함께 지운다).
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { fmtAbs } from "@/app/format-time";
import type { EntityApiResult } from "@/app/api-call";
import { reassignAlias, repromoteAliases, revertAlias, type ReassignAliasBody } from "@/app/institutions/institution-client";
import { ALIAS_LAYER_LABEL } from "@/app/institutions/institution-labels";
import { AliasReassignForm, type AliasReassignFormHandle, type AliasReassignFormStyles } from "@/app/institutions/alias-reassign-form";
import type { AliasItem } from "@/inbox/load-alias"; // 타입만(로더는 서버 모듈)
import { BAR_W, CHIP_MIN_H, COL_MIN_W, FS, FS_BADGE, GAP, RADIUS } from "@/app/home/home-scale";
import type { EvidenceProps, StageAction, StageResult, StreamCard, UndoResult } from "./stage-contract";
import { actionButton, mutedLine } from "./stage-parts";

const PICK_KEY = "pick";
const NEW_KEY = "new";

const fieldLabel = { fontSize: FS_BADGE, color: "var(--muted)" } as const;
const field = {
  height: CHIP_MIN_H, padding: `0 ${GAP.inner}px`, borderRadius: RADIUS, fontSize: FS[0], fontFamily: "inherit",
  border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)", maxWidth: "100%",
} as const;
const FORM_STYLES: AliasReassignFormStyles = {
  // 좁은 화면(375px)에서 카드 밖으로 넘치지 않게 — 줄 폭을 따르고 최대 폭만 칸 최소 폭 상수로 묶는다.
  select: { ...field, minWidth: 0, width: "100%", maxWidth: COL_MIN_W }, name: field, parent: field, button: actionButton(false),
};

const short = (t: string, n = 40) => (t.length > n ? `${t.slice(0, n)}…` : t);

/** 결정 → 무대 보고. 되돌리기 = 그 결정의 원장 행 revert(재지정·기관 아님 공통) — PATCH 응답의 revisionId를 실어 보내,
 *  그 뒤에 다른 결정(기관 페이지 표·자동 처리)이 쌓였으면 서버가 409로 막는다(엉뚱한 결정을 무르지 않게). */
async function settle(it: AliasItem, call: Promise<EntityApiResult<{ revisionId?: unknown }>>, verdict: string): Promise<StageResult> {
  const r = await call;
  if (!r.ok) return { ok: false, error: r.error };
  const revisionId = typeof r.data?.revisionId === "string" ? r.data.revisionId : undefined;
  return {
    ok: true,
    summary: `"${short(it.raw)}" → ${verdict}`,
    undo: async (): Promise<UndoResult> => {
      const u = await revertAlias(it.raw, revisionId);
      return u.ok ? { ok: true } : { ok: false, error: u.error };
    },
  };
}
/** 재지정 폼 [적용] → PATCH(local 행동 1·2의 끝 — 배선 테스트가 직접 부른다). */
export const reassign = (it: AliasItem, body: ReassignAliasBody, label: string) => settle(it, reassignAlias(it.raw, body), label);

async function repromote(it: AliasItem): Promise<StageResult> {
  const r = await repromoteAliases([it.raw]);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, summary: `"${short(it.raw)}" → 다시 자동 처리` }; // 되돌리기 없음 — 승격 회차 차례
}

function AliasEvidence({ item: it, from, decide, registerLocal }: EvidenceProps<AliasItem>) {
  const form = useRef<AliasReassignFormHandle | null>(null);
  const [error, setError] = useState<string | null>(null);
  // local 행동 처리기(계약 registerLocal) — 1 기관 select 포커스 · 2 새 기관 칸 열기. 카드가 바뀌면 Evidence째 다시 마운트된다.
  useEffect(() => {
    const offs = [
      registerLocal(PICK_KEY, () => form.current?.focusPick()),
      registerLocal(NEW_KEY, () => form.current?.startNew()),
    ];
    return () => { for (const off of offs) off(); };
  }, [registerLocal]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, fontSize: FS[0], lineHeight: 1.5 }}>
      <p style={{ margin: 0, fontSize: FS[1] }}>
        <strong style={{ borderLeft: `${BAR_W}px solid var(--border)`, paddingLeft: GAP.inner, wordBreak: "break-word" }}>{it.raw}</strong>
      </p>
      <p style={mutedLine}>
        {ALIAS_LAYER_LABEL[it.layer]} · 자동 처리 {it.verifyAttempts}회 실패
        {it.decidedAt ? ` · 마지막 결정 ${fmtAbs(new Date(it.decidedAt))}` : ""}
      </p>
      <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
        <span style={fieldLabel}>이 표기가 붙은 서재 논문 {it.paperCount}편</span>
        {it.papers.length === 0 ? (
          <p style={mutedLine}>붙은 서재 논문 없음 — 저자의 현재 소속 등 논문 밖에서 온 표기</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: GAP.block }}>
            {it.papers.map((p) => (
              <li key={p.id}>
                <Link href={withFrom(`/papers/${p.id}`, from)} style={{ color: "var(--text)", textDecoration: "none" }}>{p.title}</Link>
              </li>
            ))}
            {it.paperCount > it.papers.length && <li style={{ color: "var(--muted)", listStyle: "none" }}>외 {it.paperCount - it.papers.length}편</li>}
          </ul>
        )}
      </div>
      <div style={{ display: "flex", gap: GAP.inner, alignItems: "center", flexWrap: "wrap" }}>
        <span style={fieldLabel}>기관</span>
        <AliasReassignForm
          ref={form}
          options={it.options} busy={false} placeholder="기관 고르기…" styles={FORM_STYLES}
          onSubmit={(body, label) => { setError(null); decide(reassign(it, body, label)); }}
          onError={setError}
        />
      </div>
      {error && <p role="alert" style={{ margin: 0, fontSize: FS[0], color: "var(--err)" }}>{error}</p>}
    </div>
  );
}

function actions(it: AliasItem): StageAction[] {
  return [
    { label: "기관 고르기", title: "기존 기관 목록에서 고른 뒤 [적용] — 되돌릴 수 있다", local: PICK_KEY },
    { label: "새 기관", title: "새 기관 이름(·상위 slug)을 적고 [적용] — 되돌릴 수 있다", local: NEW_KEY },
    { label: "기관 아님", title: "이 표기는 기관이 아니다(사람 판정) — 되돌릴 수 있다", run: () => settle(it, reassignAlias(it.raw, { institutionId: null }), "기관 아님") },
    { label: "다시 자동 처리", title: "자동 처리 시도 수를 0으로 — 다음 승격 회차가 다시 묻는다", irreversible: true, run: () => repromote(it) },
  ];
}

export const aliasCard: StreamCard<AliasItem> = {
  idOf: (it) => it.raw, // 표기 원문(pk) — 흐름 안에서 유일, 재조회 뒤에도 같다
  label: (it) => `"${short(it.raw)}"`,
  actions,
  Evidence: (props) => <AliasEvidence {...props} />,
};
