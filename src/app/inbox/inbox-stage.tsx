"use client";

/**
 * 인박스 카드 무대(스펙 §3) — 카드 한 장 + 키 + 낙관 갱신 + 최근 결정. 계약은 stage-contract.ts, 순수 로직은 inbox-stage-logic.ts.
 *
 * 모드(inbox-stage-logic StageMode):
 *   cards       흐름 카드(CARDS 등록표) — 이 파일이 카드 틀을 그린다
 *   handoff     아직 카드가 없는 흐름 — 서버가 그린 임시 안내(children)를 감싸고 h/l·Esc만 받는다. 태스크 5에서 여섯 흐름이 모두
 *               카드가 돼 page는 더 쓰지 않는다(무대 로직 StageMode·keyAllowed와 함께 걷어 낼 차례 — 그 파일은 이번에 손대지 않았다).
 *   (구 passthrough — 기존 여정 큐 화면을 감싸던 모드 — 는 태스크 4가 수집 복구를 카드(repair-card.tsx)로 옮기며 지웠다.)
 *
 * 상태(StageState — 흐름별 맵, 흐름을 오가도 이번 방문 동안 남는다): 숨김(결정 중·결정됨) · 건너뜀(맨 뒤로) · 커서(카드 id 고정) ·
 * 오류 한 줄(그 흐름에서만 보인다). 최근 결정은 흐름 공용. 전이는 전부 inbox-stage-logic의 순수 함수(decideStart·decideFail·
 * undoDone·undoFail·skipCurrent·stepPrev). local 행동 등록표(계약 registerLocal)는 카드 id별 ref.
 * 서버 목록(items)은 결정·되돌리기 뒤(성공·실패 모두) router.refresh()로 다시 온다 — 숨김이 재조회 전후의 차이를 덮는다.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { STREAM_META, type StreamKey } from "@/inbox/streams";
import { FS, FS_BADGE, GAP, CHIP_MIN_H } from "@/app/home/home-scale";
import type { RegisterLocal, StageResult, StreamCard, UndoResult } from "./stage-contract";
import {
  EMPTY_STAGE, START_CURSOR, decideFail, decideStart, keyAllowed, lastUndoable, neighborStream, pushRecent, registerLocalIn,
  resolveCursor, runLocal, skipCurrent, stageActions, stageKeyAction, stagePosition, stepPrev, undoDone, undoFail, visibleOrder,
  type LocalRegistry, type ShownAction, type StageKeyAction, type StageMode, type StageState,
} from "./inbox-stage-logic";
import type { KeyTargetLike } from "@/app/journey/journey-keys";
import { Kbd, StageEmpty, actionButton, cardFrame, exitTarget, mutedLine, questionStyle, streamHref } from "./stage-parts";
import { citationCard } from "./citation-card";
import { authorCard } from "./author-card";
import { venueCard } from "./venue-card";
import { repairCard } from "./repair-card";
import { conceptCard } from "./concept-card";
import { aliasCard } from "./alias-card";

/** 흐름 카드 등록표 — 여섯 흐름 전부(태스크 5에서 마지막 둘 concept·alias가 카드가 됐다 — Record라 빠지면 tsc가 막는다).
 *  page는 "use client" 모듈의 값을 부를 수 없어 흐름 키로 로더를 직접 고른다 — 여기와 page의 분기가 같은 흐름을 말해야 한다. */
// 값 타입이 any인 이유: 흐름마다 카드 데이터 타입이 다르고, 서버 로더가 흐름 키로 그 타입의 배열을 싣는다(page.tsx).
const CARDS: Record<StreamKey, StreamCard<any>> = {
  citation: citationCard,
  author: authorCard,
  venue: venueCard,
  repair: repairCard,
  concept: conceptCard,
  alias: aliasCard,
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
  const [st, setSt] = useState<StageState>(EMPTY_STAGE);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [undoing, setUndoing] = useState<number[]>([]);
  const seq = useRef(0);
  // local 행동 등록표(계약 registerLocal) — 카드 id별. 렌더와 무관한 배선이라 ref.
  const locals = useRef<LocalRegistry>(new Map());

  const list = card ? (items ?? []) : [];
  const byId = new Map(list.map((it) => [card!.idOf(it), it] as const));
  const order = visibleOrder([...byId.keys()], st.skipped[stream] ?? [], st.hidden[stream] ?? []);
  const cur = resolveCursor(order, st.cursors[stream] ?? START_CURSOR);
  const item = cur ? byId.get(cur.id) : undefined;
  const actions: ShownAction[] = card && item !== undefined ? stageActions(card.actions(item)) : [];
  const error = st.errors[stream] ?? null;
  const curId = cur?.id ?? null;
  // 지금 카드의 Evidence가 받는 등록 함수 — 카드 id가 바뀔 때만 새로 만든다(Evidence의 등록 effect가 카드마다 한 번 돈다).
  const registerLocal = useMemo<RegisterLocal>(
    () => (key, handler) => (curId == null ? () => {} : registerLocalIn(locals.current, curId, key, handler)),
    [curId],
  );

  // 결정 보고(낙관): 카드를 즉시 숨기고 그 자리에 서는 카드로(id 고정). 실패하면 제자리로 되돌리고 오류 한 줄.
  // 성공·실패 모두 서버 목록을 다시 읽는다 — 실패가 "이미 다른 곳에서 판정됨"(404)이면 재조회가 그 카드를 걷어 낸다.
  const settle = (pending: Promise<StageResult>) => {
    if (!cur) return;
    const at = cur;
    const s = stream;
    setSt((x) => decideStart(x, s, order, at));
    const fail = (msg: string) => {
      setSt((x) => decideFail(x, s, at, msg));
      router.refresh();
    };
    pending.then(
      (r) => {
        if (!r.ok) return fail(r.error);
        seq.current += 1;
        setRecent((xs) => pushRecent(xs, { seq: seq.current, stream: s, id: at.id, summary: r.summary, undo: r.undo }));
        router.refresh();
      },
      (e: unknown) => fail(e instanceof Error ? e.message : String(e)),
    );
  };

  const trigger = (a: ShownAction) => {
    if (a.local != null) {
      if (cur) runLocal(locals.current, cur.id, a.local);
      return;
    }
    settle(a.run());
  };

  // 되돌리기: 서버 확인 뒤에 반영(낙관 아님 — 드문 경로). 되돌린 카드는 그 흐름의 지금 카드가 된다. 실패해도 재조회한다(F2).
  const undo = async (e: Recent) => {
    if (!e.undo || undoing.includes(e.seq)) return;
    setUndoing((xs) => [...xs, e.seq]);
    const r = await e.undo();
    setUndoing((xs) => xs.filter((x) => x !== e.seq));
    if (!r.ok) {
      setSt((x) => undoFail(x, e.stream, r.error));
      router.refresh();
      return;
    }
    setRecent((xs) => xs.filter((x) => x.seq !== e.seq));
    setSt((x) => undoDone(x, e.stream, e.id));
    router.refresh();
  };

  const run = (a: StageKeyAction): boolean => {
    if (a.kind === "stream") { router.push(streamHref(neighborStream(stream, a.delta), from)); return true; }
    if (a.kind === "exit") { router.push(exitTarget(from)); return true; }
    if (a.kind === "undo") { const e = lastUndoable(recent); if (!e) return false; void undo(e); return true; }
    if (!cur) return false;
    if (a.kind === "next") { setSt((x) => skipCurrent(x, stream, order, cur)); return true; }
    if (a.kind === "prev") { setSt((x) => stepPrev(x, stream, order, cur)); return true; }
    const act = actions[a.index];
    if (!act) return false;
    trigger(act);
    return true;
  };

  // 키 — 리스너는 한 번만 붙고 최신 값은 ref로 읽는다(M-7 — 렌더마다 떼였다 붙지 않게).
  const latest = useRef({ run, mode });
  useEffect(() => { latest.current = { run, mode }; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const a = stageKeyAction({
        key: e.key, code: e.code, repeat: e.repeat, target: e.target as KeyTargetLike,
        metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey,
      });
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
  const isOptional = (id: string) => {
    const it = byId.get(id);
    return it !== undefined && card?.optional != null && card.optional(it);
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.block, minWidth: 0 }}>
      {above}
      <section aria-label={meta.label} style={cardFrame}>
        <div style={{ display: "flex", alignItems: "baseline", gap: GAP.inner, flexWrap: "wrap" }}>
          <h2 style={questionStyle}>{question}</h2>
          {cur && (
            <span style={{ ...mutedLine, marginLeft: "auto", fontVariantNumeric: "tabular-nums" }}>
              {stagePosition(order, isOptional, cur.index)}
            </span>
          )}
        </div>
        {tag && <span style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>{tag}</span>}
        {error && <p role="alert" style={{ margin: 0, fontSize: FS[0], color: "var(--err)" }}>{error}</p>}
        {item === undefined || !Evidence ? (
          <StageEmpty stream={stream} />
        ) : (
          <>
            <Evidence key={cur!.id} item={item} from={streamHref(stream, null)} decide={settle} registerLocal={registerLocal} />
            {/* 행동 줄은 카드 id로 다시 마운트하고 누른 버튼의 포커스를 놓는다 — 포커스가 남으면 다음 카드에서 Enter·Space가
                그 버튼(= 같은 자리의 행동)을 눌러 읽지 않은 카드를 판정한다(구 /reconcile은 카드째 key로 재마운트했다). */}
            <div key={cur!.id} data-stage-actions={cur!.id} style={{ display: "flex", gap: GAP.inner, flexWrap: "wrap", alignItems: "center" }}>
              {actions.map((a) => (
                <span key={a.n} style={{ display: "inline-flex", alignItems: "center", gap: GAP.inner }}>
                  <button type="button" title={a.title} onClick={(e) => { e.currentTarget.blur(); trigger(a); }} style={actionButton(a.emphasized)}>
                    <Kbd>{a.n}</Kbd>{a.label}
                  </button>
                  {a.irreversible && <span style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>되돌릴 수 없음</span>}
                </span>
              ))}
              {order.length > 1 && (
                <button type="button" onClick={(e) => { e.currentTarget.blur(); run({ kind: "next" }); }} style={{ ...actionButton(false), marginLeft: "auto", color: "var(--muted)" }}>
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
      ) : (
        <>
          <Kbd>h</Kbd>/<Kbd>l</Kbd> 흐름 · <Kbd>Esc</Kbd> 나가기
        </>
      )}
    </p>
  );
}
