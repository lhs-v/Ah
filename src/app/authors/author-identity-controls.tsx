"use client";

import { useState, type Ref } from "react";
import { useRouter } from "next/navigation";
import { reverifyAuthor, revertAuthorIdentity, setAuthorS2Id, type AuthorClientResult } from "@/app/authors/author-client";
import { reverifyMessage } from "@/app/authors/author-labels";

// 정체성 블록의 사용자 경로 3종(저자 스펙 §5.3 actor user) — 수동 S2 id 지정 · 원장 행 되돌리기 · 재검증.
// 서버 블록(author-identity-block.tsx)이 노출 조건을 판정하고(되돌림 배지·attempts≥3 등) 여기는 호출·인라인
// 오류·router.refresh만 갖는다(section-editor.tsx 관례). 되돌리기·재검증은 window.confirm 1회 — 원장 행이
// 남는 사용자 명시 행위다.

const smallBtn: React.CSSProperties = {
  fontSize: 12, padding: "0.1rem 0.45rem", borderRadius: 6, border: "1px solid var(--border)",
  background: "var(--surface)", color: "var(--muted)", cursor: "pointer",
};

/**
 * 수동 S2 id 지정 폼 — 저자 페이지 정체성 블록과 인박스 저자 카드(src/app/inbox/author-card.tsx)가 같이 쓴다(같은 API).
 *   onSubmit 없음(저자 페이지): 응답을 기다려 인라인 오류 또는 router.refresh.
 *   onSubmit 있음(인박스): 요청 Promise를 호출자에게 넘기고 끝 — 무대가 낙관 갱신·오류 줄·refresh를 맡는다.
 * inputRef = 입력칸 ref(인박스 저자 카드의 "다른 프로필" 행동이 무대 계약 registerLocal로 이 칸에 포커스한다). 입력칸에서 Enter = 지정.
 */
export function AuthorS2IdForm(props: {
  authorId: string;
  currentS2Id: string | null;
  inputRef?: Ref<HTMLInputElement>;
  onSubmit?: (pending: Promise<AuthorClientResult<{ ok: true }>>, s2AuthorId: string) => void;
}) {
  const { authorId, currentS2Id, inputRef, onSubmit } = props;
  const router = useRouter();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const v = value.trim();
    if (busy || v === "" || v === currentS2Id) return;
    if (onSubmit) { onSubmit(setAuthorS2Id(authorId, v), v); return; }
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
        ref={inputRef}
        aria-label="S2 author id"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }}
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
    // 문구 조립은 순수 라벨(author-labels)에 — 예산 0 warning이 스냅샷 문구보다 앞선다.
    setMsg(reverifyMessage(r.data.warning, snapshotPresent));
    router.refresh();
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <button onClick={reverify} disabled={busy} style={smallBtn}>정체성 재검증</button>
      {msg && <span style={{ fontSize: 12, color: "var(--muted)" }}>{msg}</span>}
    </span>
  );
}
