"use client";

/**
 * 주 태스크 바꾸기·자동 링크 빼기(브리프 §4) — 논문 페이지 태스크 레인 옆의 작은 컨트롤.
 *
 * 왜 여기인가: 주 태스크는 자동으로 결정된다(CWC 첫 태스크 → 노트 연결 제안의 첫 태스크). 자동은
 * 틀릴 수 있으므로 **틀린 것이 보이는 자리**에 고칠 손잡이를 둔다 — 칩이 보이는 논문 페이지다.
 * 구 분류 카드처럼 인박스에서 미리 묻지 않는다(사람은 아직 그 논문을 읽지도 않았다).
 *
 * 두 손잡이의 주인이 다르다:
 *   · 바꾸기 → POST /api/papers/[id]/primary-task { taskId } (이미 붙은 링크들 사이의 배치)
 *   · 빼기   → POST /api/classify/batch { unlink:[{kind:"task", entityId}] } (**자동 링크만** —
 *     그 라우트의 unlinkAuto가 source='note_auto' 행만 지운다. 수확(cwc)·승인(manual) 링크는
 *     사람이 안 본 것을 지우는 셈이라 대상이 아니고, 그래서 [빼기]도 자동 링크 칩에만 붙인다.)
 *
 * 처리 뒤 router.refresh() — 칩 레인·Area는 서버에서 조립되므로 새로 읽어야 바뀐 배치가 보인다.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";

export type PrimaryTaskControlItem = { taskId: string; name: string; isPrimary: boolean; source: string };

export default function PrimaryTaskControl({
  paperId, items,
}: {
  paperId: string;
  items: PrimaryTaskControlItem[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (items.length === 0) return null;

  const primaryId = items.find((t) => t.isPrimary)?.taskId ?? "";
  const autoLinked = items.filter((t) => t.source === "note_auto");

  // try/finally인 이유: fetch가 던지면(네트워크 끊김·서버 재시작) busy가 true로 굳어 컨트롤이
  // 영구히 비활성이 된다 — 사람은 새로고침 말고는 손잡이가 없다(구 분류 카드 M-6과 같은 규율).
  const send = async (url: string, body: unknown, fallback: string) => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => null)) as { error?: string } | null;
        setErr(d?.error ?? fallback);
        return;
      }
      router.refresh();
    } catch {
      setErr("보내지 못했습니다 — 연결을 확인하고 다시 눌러 주세요");
    } finally {
      setBusy(false);
    }
  };

  const selectId = `primary-task-${paperId}`;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 11, color: "var(--muted)" }}>
      <label htmlFor={selectId}>주 태스크</label>
      <select
        id={selectId}
        value={primaryId}
        disabled={busy}
        onChange={(e) => {
          const taskId = e.target.value;
          if (taskId === "" || taskId === primaryId) return;
          void send(`/api/papers/${paperId}/primary-task`, { taskId }, "바꾸지 못했습니다");
        }}
        style={{
          fontSize: 11, padding: "2px 6px", borderRadius: 6, border: "1px solid var(--border)",
          background: "var(--bg)", color: "var(--text)", fontFamily: "inherit",
        }}
      >
        {primaryId === "" && <option value="">(없음)</option>}
        {items.map((t) => (
          <option key={t.taskId} value={t.taskId}>{t.name}</option>
        ))}
      </select>
      {autoLinked.map((t) => (
        <button
          key={t.taskId}
          type="button"
          disabled={busy}
          aria-label={`${t.name} 빼기`}
          onClick={() =>
            void send(
              "/api/classify/batch",
              { paperId, approve: [], reject: [], unlink: [{ kind: "task", entityId: t.taskId }], withSiblings: false },
              "빼지 못했습니다",
            )
          }
          style={{
            fontSize: 11, color: "var(--muted)", background: "none", border: "none",
            padding: 0, cursor: "pointer", textDecoration: "underline",
          }}
        >
          {t.name} 빼기
        </button>
      ))}
      {err && <span style={{ color: "var(--err)" }}>{err}</span>}
    </div>
  );
}
