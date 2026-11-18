"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { InstitutionAliasRow } from "@/classify/lens-queries";
import { reassignAlias, repromoteAliases, revertAlias } from "@/app/institutions/institution-client";
import {
  ALIAS_ACTOR_LABEL, ALIAS_LAYER_LABEL, ALIAS_SOURCE_LABEL, aliasReassignOptions, aliasStatusBadge,
} from "@/app/institutions/institution-labels";
import { AliasReassignForm, type AliasReassignFormStyles } from "@/app/institutions/alias-reassign-form";
import { fmtAbs } from "@/app/format-time";
import { FS, FS_BADGE } from "@/app/home/home-scale";

// 별칭(표기) 표 ⑨(기관 스펙 §8·§6) — 이 기관으로 접힌 raw 전량 + 사용자 경로 3종.
//   재지정: 기존 기관 select 또는 "새 기관…"(이름 + 상위 slug) → PATCH. 서버가 원장 행·재구축까지 한 트랜잭션.
//          폼은 인박스 alias 카드와 같은 한 벌(alias-reassign-form.tsx — 2026-10-04).
//   되돌리기: 최신 원장 행 1개(canRevert — 되돌린 행·revert 행은 서버가 먼저 닫는다, D8)·window.confirm 1회
//            (author-identity-controls.tsx:59 관례 — 원장 행이 남는 사용자 명시 행위).
//   재시도: pending(특히 3회 소진) 행 **또는 미귀속 행(institution_id IS NULL)**을 다음 승격 회차 큐로 되돌린다.
//          미귀속에는 "기관 아님"(llm·null) 판정과 되돌려 미귀속이 된(manual·null) 행이 들어온다 — 이 둘은
//          pending이 아니라서 조건이 source뿐이면 다시 물을 진입점이 아예 없었다(/institutions 미귀속 절의
//          "다음 승격 회차로 되돌릴 수 있습니다"가 거짓이 된다).
// 실패는 throw가 아니라 **행 옆 인라인 문구**(클라 래퍼 계약), 성공은 router.refresh()(section-editor 관례).

const smallBtn: React.CSSProperties = {
  fontSize: FS[0], padding: "0.1rem 0.45rem", borderRadius: 6, border: "1px solid var(--border)",
  background: "var(--surface)", color: "var(--muted)", cursor: "pointer",
};
const TD: React.CSSProperties = { padding: "4px 8px", verticalAlign: "top" };
const TH: React.CSSProperties = { padding: "4px 8px" };

const FIELD: React.CSSProperties = { fontSize: FS[0], padding: "0.1rem 0.3rem", background: "var(--bg, #0d1220)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)" };
const FORM_STYLES: AliasReassignFormStyles = {
  select: FIELD, name: { ...FIELD, width: 140 }, parent: { ...FIELD, width: 120 }, button: smallBtn,
};

function AliasRow(props: { row: InstitutionAliasRow; options: { value: string; label: string }[] }) {
  const { row, options } = props;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const badge = aliasStatusBadge(row);

  async function run(call: () => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await call();
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    router.refresh();
  }

  function revert() {
    if (!window.confirm("이 표기의 최신 판정을 되돌릴까요? 이전 기관으로 복원되고 원장에 되돌림 행이 남습니다.")) return;
    void run(() => revertAlias(row.raw));
  }

  return (
    <tr style={{ borderBottom: "1px solid var(--border)" }}>
      <td style={TD}>
        {row.raw}
        {badge && <span style={{ marginLeft: 6, fontSize: FS_BADGE, color: row.attemptsExhausted ? "var(--err)" : "var(--muted)" }}>{badge}</span>}
      </td>
      {/* 좁은 칸의 짧은 말이 세로 글자로 쪼개지지 않게(감사 §2-4 "층 세로 글자") — 넓은 재지정 칸이 남은 폭을 가진다 */}
      <td style={{ ...TD, color: "var(--muted)", whiteSpace: "nowrap" }}>{ALIAS_LAYER_LABEL[row.layer]}</td>
      <td style={{ ...TD, color: "var(--muted)", whiteSpace: "nowrap" }}>
        {ALIAS_SOURCE_LABEL[row.source]}
        {row.latestRevision && <span style={{ marginLeft: 6 }} title={row.latestRevision.reason ?? undefined}>({ALIAS_ACTOR_LABEL[row.latestRevision.actor] ?? row.latestRevision.actor})</span>}
      </td>
      <td style={{ ...TD, color: "var(--muted)", whiteSpace: "nowrap" }}>{row.decidedAt ? fmtAbs(row.decidedAt) : "—"}</td>
      <td style={TD}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <AliasReassignForm
            options={options} busy={busy} placeholder="재지정…" styles={FORM_STYLES}
            onSubmit={(body) => void run(() => reassignAlias(row.raw, body))}
            onError={setError}
          />
          {row.canRevert && <button onClick={revert} disabled={busy} style={smallBtn}>되돌리기</button>}
          {(row.source === "pending" || row.institutionId == null) && (
            <button onClick={() => void run(() => repromoteAliases([row.raw]))} disabled={busy} style={smallBtn}>재시도</button>
          )}
          {error && <span style={{ fontSize: FS[0], color: "var(--err)" }}>{error}</span>}
        </span>
      </td>
    </tr>
  );
}

/**
 * 표기 표 + "쓰이지 않는 옛 표기" 접힘(기관 스펙 §15.6) — 지금 어디에도 없는 표기(row.unused — occurrences.ts: 논문 소속·바이라인·
 * 논문 단위 기관·현재 소속 0)는 대부분 S2 저자 프로필 시절에 들어온 원장 행이다. 행은 지우지 않으므로(§3.2 되돌리기 이력) 지우지 않고
 * 접어 둔다 — 접힌 쪽도 같은 AliasTable이라 재지정·되돌리기·재시도가 그대로 선다. 기관 상세 ⑨와 /institutions 미귀속 절이 같이 쓴다.
 */
export function AliasSections(props: { rows: InstitutionAliasRow[]; institutions: { institutionId: string; name: string }[] }) {
  const { rows, institutions } = props;
  const used = rows.filter((r) => !r.unused);
  const unused = rows.filter((r) => r.unused);
  return (
    <>
      {used.length > 0 || unused.length === 0 ? (
        <AliasTable rows={used} institutions={institutions} />
      ) : (
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>지금 쓰이는 표기가 없습니다.</p>
      )}
      {unused.length > 0 && (
        <details style={{ marginTop: 8 }}>
          <summary style={{ fontSize: FS[0], color: "var(--muted)", cursor: "pointer" }}>쓰이지 않는 옛 표기 {unused.length}개</summary>
          <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "6px 0" }}>
            지금 서재의 논문에 적힌 소속·저자 표시 없이 적힌 기관·서재에 따로 적은 기관·현재 소속 어디에도 나오지 않는 표기입니다(대부분 Semantic Scholar
            저자 프로필에서 온 것). 판정 이력이 남아 있어 지우지 않고 접어 둡니다 — 검색·자동 소개·자동 판정 대상에서는 빠집니다.
          </p>
          <AliasTable rows={unused} institutions={institutions} />
        </details>
      )}
    </>
  );
}

export function AliasTable(props: { rows: InstitutionAliasRow[]; institutions: { institutionId: string; name: string }[] }) {
  const { rows, institutions } = props;
  if (rows.length === 0) {
    return <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>이 기관으로 접힌 표기가 없습니다.</p>;
  }
  const options = aliasReassignOptions(institutions);
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: FS[0] }}>
        <thead>
          <tr style={{ color: "var(--muted)", textAlign: "left", borderBottom: "1px solid var(--border)", whiteSpace: "nowrap" }}>
            <th style={TH}>표기</th><th style={TH}>층</th><th style={TH}>출처</th><th style={TH}>결정</th><th style={TH}></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => <AliasRow key={r.raw} row={r} options={options} />)}
        </tbody>
      </table>
    </div>
  );
}
