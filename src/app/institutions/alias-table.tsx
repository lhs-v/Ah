"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { InstitutionAliasRow } from "@/classify/lens-queries";
import { reassignAlias, repromoteAliases, revertAlias } from "@/app/institutions/institution-client";
import {
  ALIAS_LAYER_LABEL, ALIAS_SOURCE_LABEL, NEW_INSTITUTION_VALUE, aliasReassignOptions, aliasStatusBadge,
} from "@/app/institutions/institution-labels";
import { fmtAbs } from "@/app/format-time";

// 별칭(표기) 표 ⑨(기관 스펙 §8·§6) — 이 기관으로 접힌 raw 전량 + 사용자 경로 3종.
//   재지정: 기존 기관 select 또는 "새 기관…"(이름 + 상위 slug) → PATCH. 서버가 원장 행·재구축까지 한 트랜잭션.
//   되돌리기: 최신 원장 행 1개(canRevert — 되돌린 행·revert 행은 서버가 먼저 닫는다, D8)·window.confirm 1회
//            (author-identity-controls.tsx:59 관례 — 원장 행이 남는 사용자 명시 행위).
//   재시도: pending(특히 3회 소진) 행 **또는 미귀속 행(institution_id IS NULL)**을 다음 승격 회차 큐로 되돌린다.
//          미귀속에는 "기관 아님"(llm·null) 판정과 되돌려 미귀속이 된(manual·null) 행이 들어온다 — 이 둘은
//          pending이 아니라서 조건이 source뿐이면 다시 물을 진입점이 아예 없었다(/institutions 미귀속 절의
//          "다음 승격 회차로 되돌릴 수 있습니다"가 거짓이 된다).
// 실패는 throw가 아니라 **행 옆 인라인 문구**(클라 래퍼 계약), 성공은 router.refresh()(section-editor 관례).

const smallBtn: React.CSSProperties = {
  fontSize: 12, padding: "0.1rem 0.45rem", borderRadius: 6, border: "1px solid var(--border)",
  background: "var(--surface)", color: "var(--muted)", cursor: "pointer",
};
const TD: React.CSSProperties = { padding: "4px 8px", verticalAlign: "top" };
const TH: React.CSSProperties = { padding: "4px 8px" };

function AliasRow(props: { row: InstitutionAliasRow; options: { value: string; label: string }[] }) {
  const { row, options } = props;
  const router = useRouter();
  const [target, setTarget] = useState("");
  const [newName, setNewName] = useState("");
  const [newParent, setNewParent] = useState("");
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

  function apply() {
    if (target === "") return;
    if (target === NEW_INSTITUTION_VALUE) {
      const name = newName.trim();
      if (name === "") { setError("새 기관 이름을 입력하세요"); return; }
      const parentSlug = newParent.trim();
      void run(() => reassignAlias(row.raw, { newInstitution: { name, parentSlug: parentSlug === "" ? null : parentSlug } }));
      return;
    }
    void run(() => reassignAlias(row.raw, { institutionId: target }));
  }

  function revert() {
    if (!window.confirm("이 표기의 최신 판정을 되돌릴까요? 이전 기관으로 복원되고 원장에 되돌림 행이 남습니다.")) return;
    void run(() => revertAlias(row.raw));
  }

  return (
    <tr style={{ borderBottom: "1px solid var(--border)" }}>
      <td style={TD}>
        {row.raw}
        {badge && <span style={{ marginLeft: 6, fontSize: 11, color: row.attemptsExhausted ? "var(--err)" : "var(--muted)" }}>{badge}</span>}
      </td>
      <td style={{ ...TD, color: "var(--muted)" }}>{ALIAS_LAYER_LABEL[row.layer]}</td>
      <td style={{ ...TD, color: "var(--muted)" }}>
        {ALIAS_SOURCE_LABEL[row.source]}
        {row.latestRevision && <span style={{ marginLeft: 6 }} title={row.latestRevision.reason ?? undefined}>({row.latestRevision.actor})</span>}
      </td>
      <td style={{ ...TD, color: "var(--muted)" }}>{row.decidedAt ? fmtAbs(row.decidedAt) : "—"}</td>
      <td style={TD}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <select
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            style={{ fontSize: 12, padding: "0.1rem 0.3rem", background: "var(--bg, #0d1220)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)" }}
          >
            <option value="">재지정…</option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          {target === NEW_INSTITUTION_VALUE && (
            <>
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="새 기관 이름"
                style={{ fontSize: 12, padding: "0.1rem 0.3rem", background: "var(--bg, #0d1220)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)", width: 140 }} />
              <input value={newParent} onChange={(e) => setNewParent(e.target.value)} placeholder="상위 slug(선택)"
                style={{ fontSize: 12, padding: "0.1rem 0.3rem", background: "var(--bg, #0d1220)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)", width: 120 }} />
            </>
          )}
          <button onClick={apply} disabled={busy || target === ""} style={smallBtn}>적용</button>
          {row.canRevert && <button onClick={revert} disabled={busy} style={smallBtn}>되돌리기</button>}
          {(row.source === "pending" || row.institutionId == null) && (
            <button onClick={() => void run(() => repromoteAliases([row.raw]))} disabled={busy} style={smallBtn}>재시도</button>
          )}
          {error && <span style={{ fontSize: 12, color: "var(--err)" }}>{error}</span>}
        </span>
      </td>
    </tr>
  );
}

export function AliasTable(props: { rows: InstitutionAliasRow[]; institutions: { institutionId: string; name: string }[] }) {
  const { rows, institutions } = props;
  if (rows.length === 0) {
    return <p style={{ fontSize: 13, color: "var(--muted)", margin: 0 }}>이 기관으로 접힌 표기가 없습니다.</p>;
  }
  const options = aliasReassignOptions(institutions);
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead>
          <tr style={{ color: "var(--muted)", textAlign: "left", borderBottom: "1px solid var(--border)" }}>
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
