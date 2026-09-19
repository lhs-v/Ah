"use client";

// 정리(제안) 카드(스펙 §4.D) — 논문당 한 카드·체크 일괄·판단 근거.
// 보내는 것의 계약은 suggest-body.ts(순수)가 소유한다 — 여기는 그 상태를 손으로 만지는 화면일 뿐이다.
import { useState } from "react";
import type { RefObject } from "react";
import { btn, chip, errLine, inputStyle, linkBtn } from "./card-style";
import {
  buildSuggestionBatchBody, checkedCount, initialSuggestState, rejectItem, setDisplayName,
  setOverrideSlug, toggleItem, toggleUnlink, type SuggestCardState,
} from "./suggest-body";
import type { JourneyCardData, SuggestItem } from "@/journey/card-data";

type SuggestData = Extract<JourneyCardData, { stage: "suggest" }>;

const GROUP_LABEL: Record<SuggestData["groups"][number]["kind"], string> = {
  note_concept_link: "새 개념",
  note_benchmark_link: "새 벤치마크",
  note_task_link: "태스크 링크",
};

function ItemRow({
  item, state, set,
}: { item: SuggestItem; state: SuggestCardState; set: (s: SuggestCardState) => void }) {
  const [openQuotes, setOpenQuotes] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const slug = state.slugs[item.id] ?? item.slug;
  const name = state.names[item.id] ?? item.defaultName;
  const checked = state.checked.includes(item.id) && state.rejected[item.id] === undefined;
  const quotes = openQuotes ? item.quotes.slice(0, 2) : item.quotes.slice(0, 1);

  return (
    <div style={{ borderTop: "1px solid var(--border)", padding: "6px 0" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <input
          type="checkbox"
          checked={checked}
          onChange={() => set(toggleItem(state, item.id))}
          aria-label={`${item.slug} 승인`}
        />
        <strong style={{ fontSize: 14, color: "var(--text)" }}>{slug}</strong>
        {item.isNew && <span style={chip("gold")}>신규</span>}
        <input
          value={name}
          onChange={(e) => set(setDisplayName(state, item.id, e.target.value))}
          aria-label={`${item.slug} 표시명`}
          style={{ ...inputStyle, minWidth: 140 }}
        />
      </div>
      {item.reason && <p style={{ fontSize: 12, color: "var(--text)", margin: "4px 0 0" }}>{item.reason}</p>}
      {quotes.length > 0 && (
        <ul style={{ fontSize: 11, color: "var(--muted)", margin: "4px 0 0", paddingLeft: 16 }}>
          {quotes.map((q, i) => (
            <li key={i}>“{q}”</li>
          ))}
        </ul>
      )}
      {item.quotes.length > 1 && (
        <button type="button" onClick={() => setOpenQuotes((v) => !v)} aria-expanded={openQuotes} style={linkBtn}>
          {openQuotes ? "인용 접기" : "인용 더 보기"}
        </button>
      )}
      {item.similar.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
          <span style={{ fontSize: 11, color: "var(--muted)" }}>유사:</span>
          {item.similar.map((s) => (
            // 누르면 그 slug로 접는다(= override) — 즉시 승인이 아니라 승인 시 보낼 slug만 바뀐다.
            <button key={s.slug} type="button" title={s.name} onClick={() => set(setOverrideSlug(state, item.id, s.slug))}
              style={{ ...chip(), cursor: "pointer", background: "var(--bg)" }}>
              {s.slug}
            </button>
          ))}
        </div>
      )}
      {item.looksLikePaperName && (
        <div style={{ fontSize: 11, color: "var(--accent-gold)", marginTop: 4 }}>
          ⚠ 논문 고유 이름으로 보임 — 개념은 여러 논문이 공유하는 방법·현상입니다
        </div>
      )}
      {item.siblingCount > 0 && (
        <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
          다른 논문 {item.siblingCount}편도 제안
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
        <input
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value)}
          placeholder="거절 사유(선택)"
          aria-label={`${item.slug} 거절 사유`}
          style={{ ...inputStyle, minWidth: 120 }}
        />
        <button type="button" onClick={() => set(rejectItem(state, item.id, rejectReason.trim()))} style={btn("reject")}>
          거절
        </button>
      </div>
    </div>
  );
}

export default function SuggestCard({
  data, onDone, primaryActionRef, initialAutoLinkedOpen = false,
}: {
  data: SuggestData;
  onDone?: (paperId: string) => void;
  /** 한 편 모드 Enter가 누를 기본 버튼 — 여기서는 [정리 완료]다. */
  primaryActionRef?: RefObject<HTMLButtonElement | null>;
  /** "자동 연결됨" 절의 초기 펼침 상태. 기본은 **접힘**(§4.D) — 펼친 렌더를 보는 테스트가 쓴다. */
  initialAutoLinkedOpen?: boolean;
}) {
  const [state, setState] = useState<SuggestCardState>(() => initialSuggestState(data));
  // 기본 접힘(§4.D): 자동 연결됨은 요약 줄("자동 연결됨 N")로 존재만 알리고, 해제 손잡이는 펼쳐야 나온다.
  const [autoOpen, setAutoOpen] = useState(initialAutoLinkedOpen);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // try/finally인 이유(M-6): fetch가 **던지면**(네트워크 끊김·서버 재시작) busy가 true로 굳어
  // 카드가 영구히 비활성이 된다 — 사람은 새로고침 말고는 손잡이가 없다. 성공 경로에서 busy를
  // 내리는 것도 무해하다(onDone이 카드를 걷어 간다).
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/classify/batch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(buildSuggestionBatchBody(data, state)),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => null)) as { error?: string } | null;
        setErr(d?.error ?? "처리 실패");
        return;
      }
      onDone?.(data.paper.id);
    } catch {
      setErr("보내지 못했습니다 — 연결을 확인하고 다시 눌러 주세요");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      {data.groups.map((g) => (
        <section key={g.kind}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)", marginTop: 8 }}>
            {GROUP_LABEL[g.kind]} {g.items.length}
          </div>
          {g.items.map((item) => (
            <ItemRow key={item.id} item={item} state={state} set={setState} />
          ))}
        </section>
      ))}
      {data.autoLinked.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <button type="button" onClick={() => setAutoOpen((v) => !v)} aria-expanded={autoOpen} style={linkBtn}>
            자동 연결됨 {data.autoLinked.length}
          </button>
          {autoOpen && (
            <ul style={{ listStyle: "none", padding: 0, margin: "4px 0 0" }}>
              {data.autoLinked.map((a) => (
                <li key={a.entityId} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--muted)" }}>
                  <span>{a.slug}</span>
                  <button type="button" onClick={() => setState(toggleUnlink(state, a.entityId))} style={linkBtn}>
                    {state.unlink.includes(a.entityId) ? "해제 취소" : "해제"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
        <button ref={primaryActionRef} onClick={submit} disabled={busy} style={btn("approve")}>
          정리 완료(체크 {checkedCount(state)})
        </button>
        <label style={{ fontSize: 11, color: "var(--muted)", display: "inline-flex", alignItems: "center", gap: 4 }}>
          <input
            type="checkbox"
            checked={state.withSiblings}
            onChange={() => setState({ ...state, withSiblings: !state.withSiblings })}
          />
          같은 제안을 낸 다른 논문도 함께
        </label>
      </div>
      {err && <div style={errLine}>{err}</div>}
    </div>
  );
}
