"use client";

/**
 * "왜 보는가" 한 줄 — 논문 페이지 헤더의 표시 + 인라인 편집(브리프 §5).
 *
 * 왜 헤더인가: 이 문장은 그 논문을 **다시 열 때** 필요한 것이다("내가 이걸 왜 열었더라"). 업로드
 * 순간의 묶음 한 칸이 첫 입력이고, 그 뒤 고치는 자리는 논문을 보고 있는 여기다.
 *
 * 비어 있으면 "왜 보나요? +" 링크형 한 줄만 둔다 — 빈 입력칸을 상시 펼쳐 두면 헤더가 매번
 * "아직 안 적었다"고 잔소리한다(평시 침묵의 규율 — metaSourceBadge와 같은 판단).
 *
 * 저장은 PATCH /api/papers/[id]/why. 서버가 정규화한 값을 **그대로 되받아** 그리므로(300자 절단·
 * trim) 화면이 자기 계산을 따로 하지 않는다 — 둘이 갈리면 사람은 자기가 적은 것과 다른 줄을 본다.
 */
import { useState } from "react";
// 순수 규칙만 가져온다(클라 번들 규율) — corpus/why-note.ts는 drizzle 실물을 든다.
import { WHY_NOTE_MAX } from "@/corpus/why-note-rules";

export default function WhyNoteEdit({ paperId, initial }: { paperId: string; initial: string | null }) {
  const [value, setValue] = useState<string | null>(initial);
  const [draft, setDraft] = useState(initial ?? "");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // try/finally인 이유: fetch가 던지면 busy가 true로 굳어 칸이 영구히 비활성이 된다(구 카드 M-6).
  const save = async (next: string | null) => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/papers/${paperId}/why`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ whyNote: next }),
      });
      const body = (await res.json().catch(() => null)) as { whyNote?: string | null; error?: string } | null;
      if (!res.ok) {
        setErr(body?.error ?? "저장하지 못했습니다");
        return;
      }
      const saved = body?.whyNote ?? null;
      setValue(saved);
      setDraft(saved ?? "");
      setOpen(false);
    } catch {
      setErr("보내지 못했습니다 — 연결을 확인하고 다시 눌러 주세요");
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <div style={{ marginTop: 6, fontSize: 12, color: "var(--muted)" }}>
        {value === null ? (
          <button
            type="button"
            onClick={() => { setDraft(""); setOpen(true); }}
            style={{ fontSize: 12, color: "var(--link)", background: "none", border: "none", padding: 0, cursor: "pointer" }}
          >
            왜 보나요? +
          </button>
        ) : (
          <>
            <span>왜 보는가: {value}</span>
            <button
              type="button"
              onClick={() => { setDraft(value); setOpen(true); }}
              style={{
                marginLeft: 6, fontSize: 11, color: "var(--muted)", background: "none", border: "none",
                padding: 0, cursor: "pointer", textDecoration: "underline",
              }}
            >
              고치기
            </button>
          </>
        )}
        {err && <span style={{ marginLeft: 6, color: "var(--err)" }}>{err}</span>}
      </div>
    );
  }

  return (
    <div style={{ marginTop: 6, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <label htmlFor={`why-${paperId}`} style={{ fontSize: 11, color: "var(--muted)" }}>
        왜 보는가({WHY_NOTE_MAX}자)
      </label>
      <input
        id={`why-${paperId}`}
        value={draft}
        maxLength={WHY_NOTE_MAX}
        disabled={busy}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="이 논문을 읽는 이유 한 줄"
        style={{
          flex: "1 1 220px", minWidth: 0, fontSize: 12, padding: "3px 6px", borderRadius: 6,
          border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontFamily: "inherit",
        }}
      />
      <button
        type="button"
        disabled={busy}
        onClick={() => void save(draft.trim() === "" ? null : draft)}
        style={{ fontSize: 11, color: "var(--link)", background: "none", border: "none", padding: 0, cursor: "pointer" }}
      >
        저장
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => { setDraft(value ?? ""); setOpen(false); setErr(null); }}
        style={{ fontSize: 11, color: "var(--muted)", background: "none", border: "none", padding: 0, cursor: "pointer" }}
      >
        취소
      </button>
      {err && <span style={{ fontSize: 11, color: "var(--err)" }}>{err}</span>}
    </div>
  );
}
