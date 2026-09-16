"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { reverifyAuthor, revertAuthorIdentity, setAuthorS2Id } from "@/app/authors/author-client";

// 정체성 블록의 사용자 경로 3종(저자 스펙 §5.3 actor user) — 수동 S2 id 지정 · 원장 행 되돌리기 · 재검증.
// 서버 블록(author-identity-block.tsx)이 노출 조건을 판정하고(되돌림 배지·attempts≥3 등) 여기는 호출·인라인
// 오류·router.refresh만 갖는다(section-editor.tsx 관례). 되돌리기·재검증은 window.confirm 1회 — 원장 행이
// 남는 사용자 명시 행위다.

const smallBtn: React.CSSProperties = {
  fontSize: 12, padding: "0.1rem 0.45rem", borderRadius: 6, border: "1px solid var(--border)",
  background: "var(--surface)", color: "var(--muted)", cursor: "pointer",
};

export function AuthorS2IdForm(props: { authorId: string; currentS2Id: string | null }) {
  const { authorId, currentS2Id } = props;
  const router = useRouter();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const v = value.trim();
    if (busy || v === "" || v === currentS2Id) return;
    setBusy(true);
    setError(null);
    const r = await setAuthorS2Id(authorId, v);
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setValue("");
    router.refresh();
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="S2 author id 수동 지정"
        style={{ padding: "0.2rem 0.4rem", fontSize: 12, background: "var(--bg, #0d1220)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)", width: 160 }}
      />
      <button onClick={submit} disabled={busy || value.trim() === ""} style={smallBtn}>지정</button>
      {error && <span style={{ fontSize: 12, color: "var(--err)" }}>{error}</span>}
    </span>
  );
}

export function AuthorRevertButton(props: { authorId: string; revisionId: string }) {
  const { authorId, revisionId } = props;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function revert() {
    if (busy) return;
    if (!window.confirm("이 판정을 되돌릴까요? 정체성·링크·소속이 이전 값으로 복원되고, 교정 되돌리기는 지표·스냅샷을 비워 재수확을 예약합니다.")) return;
    setBusy(true);
    setError(null);
    const r = await revertAuthorIdentity(authorId, revisionId);
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    router.refresh();
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <button onClick={revert} disabled={busy} style={smallBtn}>되돌리기</button>
      {error && <span style={{ fontSize: 12, color: "var(--err)" }}>{error}</span>}
    </span>
  );
}

export function AuthorReverifyButton(props: { authorId: string; snapshotPresent: boolean }) {
  const { authorId, snapshotPresent } = props;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function reverify() {
    if (busy) return;
    if (!window.confirm("정체성을 다시 검증할까요? 최초 검증 큐에 다시 들어가고 다음 러너 회차에서 처리됩니다.")) return;
    setBusy(true);
    setMsg(null);
    const r = await reverifyAuthor(authorId);
    setBusy(false);
    if (!r.ok) { setMsg(r.error); return; }
    // §5.3: correct 되돌리기 직후처럼 스냅샷이 null이면 최초 버킷 술어가 스냅샷을 요구해 다음 주간 수확 뒤에 선정된다.
    setMsg(snapshotPresent ? "재검증을 요청했습니다 — 다음 러너 회차에 처리됩니다" : "재검증을 요청했습니다 — 재수확 대기(다음 주간 수확 또는 /api/harvest {authors:true} 뒤 선정)");
    router.refresh();
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <button onClick={reverify} disabled={busy} style={smallBtn}>정체성 재검증</button>
      {msg && <span style={{ fontSize: 12, color: "var(--muted)" }}>{msg}</span>}
    </span>
  );
}
