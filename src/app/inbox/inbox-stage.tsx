"use client";

/**
 * 인박스 카드 무대(스펙 §3) — 카드 한 장 + 키 + 낙관 갱신 + 최근 결정. 계약은 stage-contract.ts, 순수 로직은 inbox-stage-logic.ts.
 *
 * 모드(inbox-stage-logic StageMode):
 *   cards       흐름 카드(CARDS 등록표) — 이 파일이 카드 틀을 그린다
 *   handoff     아직 카드가 없는 흐름 — 서버가 그린 임시 안내(children)를 감싸고 h/l·Esc만 받는다(태스크 3~5에서 사라진다)
 *   passthrough 기존 화면을 감싼 흐름(수집 복구 — 태스크 4가 카드로 옮긴다) — children 그대로, h/l만 받는다
 *
 * 상태(흐름별 맵 — 흐름을 오가도 이번 방문 동안 남는다): 숨김(결정 중·결정됨) · 건너뜀(맨 뒤로) · 커서 · 최근 결정(흐름 공용).
 * 서버 목록(items)은 결정·되돌리기 성공 뒤 router.refresh()로 다시 온다 — 숨김이 재조회 전후의 차이를 덮는다.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { STREAM_META, type StreamKey } from "@/inbox/streams";
import { FS, FS_BADGE, GAP, CHIP_MIN_H } from "@/app/home/home-scale";
import type { StageResult, StreamCard, UndoResult } from "./stage-contract";
import {
  START_CURSOR, addId, cursorAfterSkip, cursorStep, keyAllowed, lastUndoable, neighborStream, positionLabel, pushRecent,
  removeId, resolveCursor, skipToBack, stageActions, stageKeyAction, visibleOrder,
  type ShownAction, type StageCursor, type StageKeyAction, type StageMode, type StreamIds,
} from "./inbox-stage-logic";
import type { KeyTargetLike } from "@/app/journey/journey-keys";
import { Kbd, StageEmpty, actionButton, cardFrame, mutedLine, questionStyle, streamHref } from "./stage-parts";
import { citationCard } from "./citation-card";
import { authorCard } from "./author-card";
import { venueCard } from "./venue-card";

/** 흐름 카드 등록표 — 카드가 있는 흐름만. 없는 흐름은 page가 handoff·passthrough로 그린다
 *  (page는 "use client" 모듈의 값을 부를 수 없어 흐름 키로 직접 고른다 — 여기와 page의 분기가 같은 흐름을 말해야 한다). */
// 값 타입이 any인 이유: 흐름마다 카드 데이터 타입이 다르고, 서버 로더가 흐름 키로 그 타입의 배열을 싣는다(page.tsx).
const CARDS: Partial<Record<StreamKey, StreamCard<any>>> = {
  citation: citationCard,
  author: authorCard,
  venue: venueCard,
};

type Recent = {
  seq: number; stream: StreamKey; id: string; summary: string;
  undo?: () => Promise<UndoResult>;
};

export default function InboxStage({ stream, from, mode, items, children, above, below }: {
  stream: StreamKey;
  /** 받은 유효한 ?from(없으면 null) — Esc 목적지·흐름 이동 링크에 잇는다. */
  from: string | null;
  mode: StageMode;
  /** cards 모드의 카드 데이터(서버 로더 순서 그대로). */
  items?: unknown[];
  children?: ReactNode;
  /** cards 모드에서 카드 위·아래에 서는 흐름 줄(서버가 그린다 — 출처 확정의 선택 목록 링크, 수집 복구의 흡수 알림·노트 대기 상태 등).
   *  카드 상태와 무관한 흐름 단위 정보라 빈 상태에도 선다. */
  above?: ReactNode;
  below?: ReactNode;
}) {
  const router = useRouter();
  const card = mode === "cards" ? CARDS[stream] : undefined;
  const [hidden, setHidden] = useState<StreamIds>({});
  const [skipped, setSkipped] = useState<StreamIds>({});
  const [cursors, setCursors] = useState<Partial<Record<StreamKey, StageCursor>>>({});
  const [recent, setRecent] = useState<Recent[]>([]);
  const [undoing, setUndoing] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const list = card ? (items ?? []) : [];
  const byId = new Map(list.map((it) => [card!.idOf(it), it] as const));
  const order = visibleOrder([...byId.keys()], skipped[stream] ?? [], hidden[stream] ?? []);
  const cur = resolveCursor(order, cursors[stream] ?? START_CURSOR);
  const item = cur ? byId.get(cur.id) : undefined;
  const actions: ShownAction[] = card && item !== undefined ? stageActions(card.actions(item)) : [];
  const setCursor = (s: StreamKey, c: StageCursor) => setCursors((m) => ({ ...m, [s]: c }));

  // 결정 보고(낙관): 카드를 즉시 숨기고 같은 자리의 다음 카드로. 실패하면 제자리로 되돌리고 오류 한 줄.
  const settle = (pending: Promise<StageResult>) => {
    if (!cur) return;
    const { id, index } = cur;
    const s = stream;
    setError(null);
    setHidden((m) => addId(m, s, id));
    setCursor(s, { id: null, index });
    const fail = (msg: string) => {
      setHidden((m) => removeId(m, s, id));
      setCursor(s, { id, index });
      setError(`저장 실패 — 카드를 되돌렸습니다(${msg})`);
    };
    pending.then(
      (r) => {
        if (!r.ok) return fail(r.error);
        seq.current += 1;
        setRecent((xs) => pushRecent(xs, { seq: seq.current, stream: s, id, summary: r.summary, undo: r.undo }));
        router.refresh();
      },
      (e: unknown) => fail(e instanceof Error ? e.message : String(e)),
    );
  };

  const trigger = (a: ShownAction) => {
    const r = a.run();
    if (r !== "local") settle(r);
  };

  // 되돌리기: 서버 확인 뒤에 반영(낙관 아님 — 드문 경로). 되돌린 카드는 그 흐름의 지금 카드가 된다.
  const undo = async (e: Recent) => {
    if (!e.undo || undoing.includes(e.seq)) return;
    setUndoing((xs) => [...xs, e.seq]);
    setError(null);
    const r = await e.undo();
    setUndoing((xs) => xs.filter((x) => x !== e.seq));
    if (!r.ok) {
      setError(`되돌리지 못했습니다(${r.error})`);
      return;
    }
    setRecent((xs) => xs.filter((x) => x.seq !== e.seq));
    setHidden((m) => removeId(m, e.stream, e.id));
    setSkipped((m) => removeId(m, e.stream, e.id));
    setCursors((m) => ({ ...m, [e.stream]: { id: e.id, index: m[e.stream]?.index ?? 0 } }));
    router.refresh();
  };

  const exitTo = from ?? "/";
  const run = (a: StageKeyAction): boolean => {
    if (a.kind === "stream") { router.push(streamHref(neighborStream(stream, a.delta), from)); return true; }
    if (a.kind === "exit") { router.push(exitTo); return true; }
    if (a.kind === "undo") { const e = lastUndoable(recent); if (!e) return false; void undo(e); return true; }
    if (!cur) return false;
    if (a.kind === "next") {
      setSkipped((m) => ({ ...m, [stream]: skipToBack(m[stream] ?? [], cur.id) }));
      setCursor(stream, cursorAfterSkip(order, cur.index));
      return true;
    }
    if (a.kind === "prev") { setCursor(stream, cursorStep(order, cur.index, -1)); return true; }
    const act = actions[a.index];
    if (!act) return false;
    trigger(act);
    return true;
  };

  // 키 — 리스너는 한 번만 붙고 최신 값은 ref로 읽는다(useDeckKeys와 같은 규율, M-7).
  const latest = useRef({ run, mode });
  useEffect(() => { latest.current = { run, mode }; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const a = stageKeyAction({ key: e.key, target: e.target as KeyTargetLike, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey });
      if (!a || !keyAllowed(a, latest.current.mode)) return;
      if (latest.current.run(a)) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (mode !== "cards") {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
        <KeyHint mode={mode} />
        {children}
      </div>
    );
  }

  const meta = STREAM_META[stream];
  const question = item !== undefined && card?.question ? card.question(item) : meta.question;
  const tag = item !== undefined && card?.tag ? card.tag(item) : null;
  const Evidence = card?.Evidence;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.block, minWidth: 0 }}>
      {above}
      <section aria-label={meta.label} style={cardFrame}>
        <div style={{ display: "flex", alignItems: "baseline", gap: GAP.inner, flexWrap: "wrap" }}>
          <h2 style={questionStyle}>{question}</h2>
          {cur && (
            <span style={{ ...mutedLine, marginLeft: "auto", fontVariantNumeric: "tabular-nums" }}>
              {positionLabel(cur.index, order.length)}
            </span>
          )}
        </div>
        {tag && <span style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>{tag}</span>}
        {error && <p role="alert" style={{ margin: 0, fontSize: FS[0], color: "var(--err)" }}>{error}</p>}
        {item === undefined || !Evidence ? (
          <StageEmpty stream={stream} />
        ) : (
          <>
            <Evidence key={cur!.id} item={item} from={streamHref(stream, null)} decide={settle} />
            <div style={{ display: "flex", gap: GAP.inner, flexWrap: "wrap", alignItems: "center" }}>
              {actions.map((a) => (
                <span key={a.n} style={{ display: "inline-flex", alignItems: "center", gap: GAP.inner }}>
                  <button type="button" title={a.title} onClick={() => trigger(a)} style={actionButton(a.emphasized)}>
                    <Kbd>{a.n}</Kbd>{a.label}
                  </button>
                  {a.irreversible && <span style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>되돌릴 수 없음</span>}
                </span>
              ))}
              {order.length > 1 && (
                <button type="button" onClick={() => run({ kind: "next" })} style={{ ...actionButton(false), marginLeft: "auto", color: "var(--muted)" }}>
                  건너뛰기 <Kbd>j</Kbd>
                </button>
              )}
            </div>
            <p style={mutedLine}>{meta.effect}</p>
          </>
        )}
      </section>
      {below}
      <KeyHint mode="cards" />
      <section aria-label="최근 결정" style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
        <span style={{ fontSize: FS_BADGE, letterSpacing: 0.8, color: "var(--muted)" }}>최근 결정 — 이번 방문</span>
        {recent.length === 0 ? (
          <p style={mutedLine}>아직 없음</p>
        ) : (
          <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
            {recent.map((e) => (
              <li
                key={e.seq}
                style={{
                  display: "flex", alignItems: "center", gap: GAP.inner, minHeight: CHIP_MIN_H,
                  borderBottom: "1px solid var(--border)", fontSize: FS[0],
                }}
              >
                <span style={{ color: "var(--muted)", flex: "0 0 auto" }}>{STREAM_META[e.stream].label}</span>
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={e.summary}>
                  {e.summary}
                </span>
                {e.undo ? (
                  <button
                    type="button"
                    disabled={undoing.includes(e.seq)}
                    onClick={() => void undo(e)}
                    style={{ background: "none", border: 0, padding: 0, fontFamily: "inherit", fontSize: FS[0], color: "var(--link)", cursor: "pointer" }}
                  >
                    되돌리기
                  </button>
                ) : (
                  <span style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>되돌릴 수 없음</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** 키 안내 한 줄 — 모드가 받는 키만 적는다. */
function KeyHint({ mode }: { mode: StageMode }) {
  return (
    <p style={{ ...mutedLine, fontSize: FS_BADGE }}>
      키:{" "}
      {mode === "cards" ? (
        <>
          <Kbd>j</Kbd> 건너뛰기 · <Kbd>k</Kbd> 이전 · <Kbd>h</Kbd>/<Kbd>l</Kbd> 흐름 · <Kbd>1</Kbd>~<Kbd>4</Kbd> 행동 ·{" "}
          <Kbd>Enter</Kbd> 1번 · <Kbd>u</Kbd> 되돌리기 · <Kbd>Esc</Kbd> 나가기
        </>
      ) : mode === "handoff" ? (
        <>
          <Kbd>h</Kbd>/<Kbd>l</Kbd> 흐름 · <Kbd>Esc</Kbd> 나가기
        </>
      ) : (
        <>
          <Kbd>h</Kbd>/<Kbd>l</Kbd> 흐름
        </>
      )}
    </p>
  );
}
