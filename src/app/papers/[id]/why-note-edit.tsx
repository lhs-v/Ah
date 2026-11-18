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
 * 저장은 PATCH /api/papers/[id]/why. 서버가 정규화한 값을 **그대로 되받아** 그리므로(WHY_NOTE_MAX 절단·
 * 앞뒤 trim) 화면이 자기 계산을 따로 하지 않는다 — 둘이 갈리면 사람은 자기가 적은 것과 다른 줄을 본다.
 *
 * 편집칸이 textarea인 이유(2026-10-19 — 대화 포착 스펙 §8 우려): 대화 포착이 이유를 `\n\n[날짜 대화] 이유`로 이어 쓰므로 이 칸은
 * 여러 줄이다. 한 줄 input은 줄바꿈을 지워 저장했고 상한 300이 뒤를 잘랐다. 이제 3행 고정(자동으로 늘어나지 않고 넘치면 스크롤)·
 * 상한 2000(서버와 같은 상수)이고, 표시는 pre-line으로 줄바꿈을 그대로 보인다.
 */
import { useState } from "react";
// 순수 규칙만 가져온다(클라 번들 규율) — corpus/why-note.ts는 drizzle 실물을 든다.
import { WHY_NOTE_MAX } from "@/corpus/why-note-rules";
import { apiCall, serverError } from "@/app/api-call";
import { FS, FS_BADGE } from "@/app/home/home-scale";
import { ClampMore } from "@/app/clamp-more";

/** 왜 보는가 표시의 줄 높이(두 줄까지 보이고 `더 보기` — 사용자 11-18: 두 문단이 레인을 밀어냈다). */
const WHY_LINE_H = 1.5;

/** 문단(빈 줄로 나뉜 덩어리) — 문단 사이 빈 줄을 그리지 않는다(접힌 두 줄의 한 줄을 빈 줄이 먹지 않게). 각 문단은 새 줄에서 시작한다. */
export function whyParagraphs(value: string): string[] {
  return value.split(/\n\s*\n/).map((p) => p.trim()).filter((p) => p.length > 0);
}

export default function WhyNoteEdit({ paperId, initial }: { paperId: string; initial: string | null }) {
  const [value, setValue] = useState<string | null>(initial);
  const [draft, setDraft] = useState(initial ?? "");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // try/finally인 이유: 요청이 던지면 busy가 true로 굳어 칸이 영구히 비활성이 된다(구 카드 M-6).
  const save = async (next: string | null) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await apiCall<{ whyNote?: string | null }>(`/api/papers/${paperId}/why`, "PATCH", { whyNote: next });
      if (r.status === 0) {
        setErr("보내지 못했습니다 — 연결을 확인하고 다시 눌러 주세요");
        return;
      }
      if (!r.ok) {
        setErr(serverError(r) ?? "저장하지 못했습니다");
        return;
      }
      const saved = r.data.whyNote ?? null;
      setValue(saved);
      setDraft(saved ?? "");
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <div style={{ marginTop: 6, fontSize: FS[0], color: "var(--muted)" }}>
        {value === null ? (
          <button
            type="button"
            onClick={() => { setDraft(""); setOpen(true); }}
            style={{ fontSize: FS[0], color: "var(--link)", background: "none", border: "none", padding: 0, cursor: "pointer" }}
          >
            왜 보나요? +
          </button>
        ) : (
          <ClampMore
            id={`why-${paperId}-text`}
            lineHeightPx={FS[0] * WHY_LINE_H}
            extra={(
              <button
                type="button"
                onClick={() => { setDraft(value); setOpen(true); }}
                style={{
                  fontSize: FS_BADGE, color: "var(--muted)", background: "none", border: "none",
                  padding: 0, cursor: "pointer", textDecoration: "underline",
                }}
              >
                고치기
              </button>
            )}
          >
            <div style={{ lineHeight: WHY_LINE_H, wordBreak: "keep-all", overflowWrap: "break-word" }}>
              {whyParagraphs(value).map((p, i) => (
                <div key={i} style={{ whiteSpace: "pre-line" }}>{i === 0 ? `왜 보는가: ${p}` : p}</div>
              ))}
            </div>
          </ClampMore>
        )}
        {err && <span style={{ marginLeft: 6, color: "var(--err)" }}>{err}</span>}
      </div>
    );
  }

  return (
    <div style={{ marginTop: 6, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <label htmlFor={`why-${paperId}`} style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>
        왜 보는가({WHY_NOTE_MAX}자)
      </label>
      <textarea
        id={`why-${paperId}`}
        value={draft}
        maxLength={WHY_NOTE_MAX}
        rows={3}
        disabled={busy}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="이 논문을 읽는 이유"
        style={{
          flex: "1 1 100%", minWidth: 0, fontSize: FS[0], padding: "3px 6px", borderRadius: 6,
          border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontFamily: "inherit",
          overflowY: "auto", resize: "vertical",
        }}
      />
      <button
        type="button"
        disabled={busy}
        onClick={() => void save(draft.trim() === "" ? null : draft)}
        style={{ fontSize: FS_BADGE, color: "var(--link)", background: "none", border: "none", padding: 0, cursor: "pointer" }}
      >
        저장
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => { setDraft(value ?? ""); setOpen(false); setErr(null); }}
        style={{ fontSize: FS_BADGE, color: "var(--muted)", background: "none", border: "none", padding: 0, cursor: "pointer" }}
      >
        취소
      </button>
      {err && <span style={{ fontSize: FS_BADGE, color: "var(--err)" }}>{err}</span>}
    </div>
  );
}
