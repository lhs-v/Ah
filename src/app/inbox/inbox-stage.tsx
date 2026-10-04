"use client";

/**
 * 인박스 카드 무대(스펙 §3) — 카드 한 장 + 키 + 낙관 갱신 + 최근 결정. 계약은 stage-contract.ts, 순수 로직은 inbox-stage-logic.ts.
 *
 * 여섯 흐름이 모두 카드(CARDS 등록표)다 — 이 파일이 카드 틀을 그린다. (구 모드 둘 — 여정 큐 화면을 감싸던 passthrough·
 * 카드가 없던 흐름의 임시 안내 handoff — 는 태스크 4·6에서 지웠다.)
 *
 * 상태(StageState — 흐름별 맵, 흐름을 오가도 이번 방문 동안 남는다): 숨김(결정 중·결정됨) · 건너뜀(제 구간의 끝으로) ·
 * 커서(카드 id 고정) · 재조회 대기(성공한 결정) · 오류 한 줄(그 흐름에서만 보인다) · 되돌리기 오류(최근 결정 줄 아래 — 흐름 무관).
 * 최근 결정은 흐름 공용. 전이는 전부 inbox-stage-logic의 순수 함수(decideStart·decideFail·decideSettled·serverArrived·
 * undoDone·undoFail·skipCurrent·stepPrev). local 행동 등록표(계약 registerLocal)는 카드 id별 ref.
 * 서버 목록(items)은 결정·되돌리기 뒤(성공·실패 모두) router.refresh()로 다시 온다 — 숨김이 재조회 전후의 차이를 덮는다.
 * 목록이 올 때마다 세대(gen)를 하나 올리고, 그보다 앞서 성공한 결정의 카드가 새 목록에도 있으면 숨김에서 푼다(serverArrived).
 * 한계: 결정 전에 띄운 다른 재조회가 결정 뒤에 도착하면 그 카드가 한 번 다시 섰다가 다음 재조회에 사라질 수 있다(커서는 id 고정이라
 * 보던 카드는 바뀌지 않는다).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { STREAM_META, type StreamKey } from "@/inbox/streams";
import { FS, FS_BADGE, GAP, CHIP_MIN_H } from "@/app/home/home-scale";
import type { RegisterLocal, StageResult, StreamCard, UndoResult } from "./stage-contract";
import {
  EMPTY_STAGE, START_CURSOR, allowsAct, cursorAfterHide, decideFail, decideSettled, decideStart, lastUndoable, markUndone,
  neighborStream, pushRecent, registerLocalIn, resolveCursor, runLocal, serverArrived, skipCurrent, stageActions, stageKeyAction,
  stagePosition, stepPrev, undoDone, undoFail, visibleOrder,
  type LocalRegistry, type ShownAction, type StageKeyAction, type StageState,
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
  /** 되돌렸다 — 줄은 남고 "덱으로 돌아옴"(markUndone). */
  undone?: boolean;
};

export default function InboxStage({ stream, from, items, above, below }: {
  stream: StreamKey;
  /** 받은 유효한 ?from(없으면 null) — Esc 목적지·흐름 이동 링크에 잇는다. */
  from: string | null;
  /** 카드 데이터(서버 로더 순서 그대로). */
  items: unknown[];
  /** 카드 위·아래에 서는 흐름 줄(서버가 그린다 — 출처 확정의 선택 목록 링크, 수집 복구의 흡수 알림·노트 대기 상태 등).
   *  카드 상태와 무관한 흐름 단위 정보라 빈 상태에도 선다. */
  above?: ReactNode;
  below?: ReactNode;
}) {
  const router = useRouter();
  const card = CARDS[stream];
  const [st, setSt] = useState<StageState>(EMPTY_STAGE);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [undoing, setUndoing] = useState<number[]>([]);
  const seq = useRef(0);
  // local 행동 등록표(계약 registerLocal) — 카드 id별. 렌더와 무관한 배선이라 ref.
  const locals = useRef<LocalRegistry>(new Map());

  // 서버 목록 세대 — 목록(items)이 올 때마다 하나 올린다. 성공한 결정은 그때의 세대를 적어 두고, 더 새 목록이 오면
  // 그것이 결정 뒤의 재조회다(serverArrived — 여전히 목록에 있는 카드는 숨김에서 푼다).
  const gen = useRef(0);
  useEffect(() => {
    gen.current += 1;
    const g = gen.current;
    const ids = items.map((it) => card.idOf(it));
    setSt((x) => serverArrived(x, stream, ids, g));
  }, [items, stream, card]);

  const byId = new Map(items.map((it) => [card.idOf(it), it] as const));
  const isOptional = (id: string) => {
    const it = byId.get(id);
    return it !== undefined && card.optional != null && card.optional(it);
  };
  const order = visibleOrder([...byId.keys()], st.skipped[stream] ?? [], st.hidden[stream] ?? [], isOptional);
  const cur = resolveCursor(order, st.cursors[stream] ?? START_CURSOR);
  const item = cur ? byId.get(cur.id) : undefined;
  const actions: ShownAction[] = item !== undefined ? stageActions(card.actions(item)) : [];
  const error = st.errors[stream] ?? null;
  const curId = cur?.id ?? null;
  // 지금 카드의 Evidence가 받는 등록 함수 — 카드 id가 바뀔 때만 새로 만든다(Evidence의 등록 effect가 카드마다 한 번 돈다).
  const registerLocal = useMemo<RegisterLocal>(
    () => (key, handler) => (curId == null ? () => {} : registerLocalIn(locals.current, curId, key, handler)),
    [curId],
  );

  // 결정 보고(낙관): 카드를 즉시 숨기고 그 자리에 서는 카드로(id 고정). 실패하면 덱에 되돌리고 오류 한 줄(사용자가 이미
  // 넘어갔으면 커서는 그대로 — decideFail). 성공·실패 모두 서버 목록을 다시 읽는다 — 실패가 "이미 다른 곳에서 판정됨"(404)이면
  // 재조회가 그 카드를 걷어 낸다. 성공한 카드는 재조회까지 숨긴 채 기다린다(decideSettled → serverArrived).
  const settle = (pending: Promise<StageResult>) => {
    if (!cur || item === undefined) return;
    const at = cur;
    const s = stream;
    const landed = cursorAfterHide(order, at); // decideStart가 세우는 커서와 같은 계산
    const label = card.label(item);
    setSt((x) => decideStart(x, s, order, at));
    const fail = (msg: string) => {
      setSt((x) => decideFail(x, s, { at, landed, msg, label }));
      router.refresh();
    };
    pending.then(
      (r) => {
        if (!r.ok) return fail(r.error);
        seq.current += 1;
        setRecent((xs) => pushRecent(xs, { seq: seq.current, stream: s, id: at.id, summary: r.summary, undo: r.undo }));
        setSt((x) => decideSettled(x, s, at.id, gen.current));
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

  // 되돌리기: 서버 확인 뒤에 반영(낙관 아님 — 드문 경로). 되돌린 카드는 덱에 돌아오고(보고 있는 카드는 그대로) 줄에
  // "덱으로 돌아옴". 실패는 그 결정 줄 아래 한 줄(흐름 무관). 실패해도 재조회한다.
  const undo = async (e: Recent) => {
    if (!e.undo || e.undone || undoing.includes(e.seq)) return;
    setUndoing((xs) => [...xs, e.seq]);
    const r = await e.undo();
    setUndoing((xs) => xs.filter((x) => x !== e.seq));
    if (!r.ok) {
      setSt((x) => undoFail(x, e.seq, r.error));
      router.refresh();
      return;
    }
    setRecent((xs) => markUndone(xs, e.seq));
    setSt((x) => undoDone(x, e.stream, e.id, e.seq));
    router.refresh();
  };

  const run = (a: StageKeyAction): boolean => {
    if (a.kind === "stream") { router.push(streamHref(neighborStream(stream, a.delta), from)); return true; }
    if (a.kind === "exit") { router.push(exitTarget(from)); return true; }
    if (a.kind === "undo") { const e = lastUndoable(recent); if (!e) return false; void undo(e); return true; }
    if (!cur) return false;
    if (a.kind === "next") { setSt((x) => skipCurrent(x, stream, order, cur, isOptional)); return true; }
    if (a.kind === "prev") { setSt((x) => stepPrev(x, stream, order, cur)); return true; }
    const act = actions[a.index];
    if (!act) return false;
    if (!allowsAct(a, act)) return false; // Enter는 되돌릴 수 없는 행동을 확정하지 않는다(숫자 키·클릭만)
    trigger(act);
    return true;
  };

  // 키 — 리스너는 한 번만 붙고 최신 값은 ref로 읽는다(M-7 — 렌더마다 떼였다 붙지 않게).
  const latest = useRef({ run });
  useEffect(() => { latest.current = { run }; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const a = stageKeyAction({
        key: e.key, code: e.code, repeat: e.repeat, target: e.target as KeyTargetLike,
        metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey,
      });
      if (!a) return;
      if (latest.current.run(a)) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const meta = STREAM_META[stream];
  const question = item !== undefined && card.question ? card.question(item) : meta.question;
  const tag = item !== undefined && card.tag ? card.tag(item) : null;
  const Evidence = card.Evidence;
  // 대기 0건 ∧ 선택 카드만 남음(선택이 대기 뒤에 이어지는 흐름 — 인용 중요도): 레일과 같은 말을 카드 위에 먼저 적는다.
  const waitingEmpty = card.optionalTrailing === true && order.length > 0 && order.every(isOptional);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.block, minWidth: 0 }}>
      {above}
      {waitingEmpty && <StageEmpty stream={stream} />}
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
        {item === undefined ? (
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
      <KeyHint />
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
                  display: "flex", alignItems: "center", gap: GAP.inner, minHeight: CHIP_MIN_H, flexWrap: "wrap",
                  borderBottom: "1px solid var(--border)", fontSize: FS[0],
                }}
              >
                <span style={{ color: "var(--muted)", flex: "0 0 auto" }}>{STREAM_META[e.stream].label}</span>
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={e.summary}>
                  {e.summary}
                </span>
                {e.undone ? (
                  <span style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>덱으로 돌아옴</span>
                ) : e.undo ? (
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
                {st.undoError?.seq === e.seq && (
                  <p role="alert" style={{ margin: 0, flexBasis: "100%", fontSize: FS[0], color: "var(--err)" }}>{st.undoError.message}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** 키 안내 한 줄. */
function KeyHint() {
  return (
    <p style={{ ...mutedLine, fontSize: FS_BADGE }}>
      키: <Kbd>j</Kbd> 건너뛰기 · <Kbd>k</Kbd> 이전 · <Kbd>h</Kbd>/<Kbd>l</Kbd> 흐름 · <Kbd>1</Kbd>~<Kbd>4</Kbd> 행동 ·{" "}
      <Kbd>Enter</Kbd> 1번(되돌릴 수 있을 때) · <Kbd>u</Kbd> 되돌리기 · <Kbd>Esc</Kbd> 나가기
    </p>
  );
}
