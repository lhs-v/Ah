"use client";

// 저자 페이지 `▸ 관리`의 "합친 저자" 한 줄의 단추(저자 스펙 §17.2 되돌리기 · 기관 스펙 §17.1 `합친 것 되돌리기`) — 인박스 "이 두 저자는 같은 사람인가?"
// 카드의 [되돌리기]와 같은 클라 함수·같은 API(POST /api/authors/merge {action:"undo_merge"} → src/authors/merge.ts undoAuthorMerge — 옮긴 논문 행·관찰·
// S2 id를 근거대로 정확히 되감는다). 누르기 전에 한 번 묻는다 · 거절(합친 저자가 그 뒤 다시 합쳐짐 등)은 줄 옆에 서버 문구 그대로 · 되면 페이지를 다시 읽는다.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { undoAuthorPairMerge } from "@/app/inbox/author-pair-client";
import { eulreul } from "@/lib/ko-particle";
import { UNDO_MERGE } from "@/institutions/position-words";
import { FS, TOUCH_TARGET } from "@/app/home/home-scale";

export function AuthorMergeUndoButton(props: { relationId: string; name: string; canonical: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function undo() {
    if (busy) return;
    if (!window.confirm(`${props.name}${eulreul(props.name)} ${props.canonical}에서 다시 떼어 따로 둘까요? 합칠 때 옮긴 논문·소속이 ${props.name}에게 돌아갑니다.`)) return;
    setBusy(true);
    setError(null);
    const r = await undoAuthorPairMerge(props.relationId);
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    router.refresh();
  }
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <button type="button" onClick={undo} disabled={busy}
        style={{ minHeight: TOUCH_TARGET, padding: 0, border: 0, background: "transparent", fontFamily: "inherit", fontSize: FS[0], color: "var(--link)", cursor: busy ? "default" : "pointer" }}>
        {UNDO_MERGE}
      </button>
      {error && <span style={{ fontSize: FS[0], color: "var(--err)" }}>{error}</span>}
    </span>
  );
}
