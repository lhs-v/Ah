/**
 * 인박스 무대 순수 로직(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §3) — 카드 순서·건너뛰기·지금 카드·결정·되돌리기의 상태 전이·
 * 결정 이력·"i / N"·행동 선언 → 숫자 키·키 → 행동·local 행동 등록표.
 * 무대(inbox-stage.tsx)는 이 함수들로 상태를 옮기고 화면만 그린다. 테스트: tests/inbox/stage-logic.test.ts.
 *
 * 순서 모델: 서버가 준 순서(serverIds)에서 숨긴 것(결정 중·결정됨)을 빼고, 건너뛴 것은 건너뛴 순서대로 **제 구간의 끝**에 둔다
 * (대기 카드는 대기 구간 끝 — 선택 카드 뒤로 밀리지 않는다, 선택 카드는 맨 끝).
 * 지금 카드는 id로 기억한다 — 결정·건너뛰기 뒤에도 **그때 화면에 서는 카드의 id**로 고정해서, 재조회로 서버 순서가 바뀌어도
 * 보던 카드가 다른 카드로 바뀌지 않는다(읽지 않은 카드에 숫자 키가 적용되지 않게). 그 id가 사라졌을 때만(다른 곳에서 판정)
 * 같은 자리의 카드로 잇는다. 결정 실패·되돌리기로 카드가 덱에 돌아와도 사용자가 이미 다른 카드를 보고 있으면 커서는 그대로다.
 * 건너뛰기·숨김은 이번 방문 동안만 산다(무대 상태 — 저장하지 않는다, 스펙 H9 "미루기 없음").
 * 숨김은 결정이 성공한 뒤의 **첫 재조회**까지만 산다 — 그 재조회에도 서버 목록에 남은 카드(예: 다시 시도 → 처리 중인 복구 카드)는
 * 숨김에서 풀려 덱에 다시 선다(레일 수에는 있는데 카드로는 안 보이는 일이 없게).
 */
import { hasCommandModifier, keyBelongsToTarget, type KeyTargetLike } from "@/app/journey/journey-keys";
import { STREAM_KEYS, type StreamKey } from "@/inbox/streams";
import type { StageAction } from "./stage-contract";

/** 최근 결정 줄 상한(스펙 H5 "최대 10개"). */
export const RECENT_MAX = 10;
/** 행동 상한 — 숫자 키 1~4(스펙 H4 "행동 2~4개"). */
export const ACTION_MAX = 4;

/** 선택 카드 판정(계약 optional) — 없으면 전부 대기. */
export type IsOptional = (id: string) => boolean;
const NONE_OPTIONAL: IsOptional = () => false;

/** 보이는 순서 = 서버 순서 − 숨김, 건너뛴 것은 건너뛴 순서대로 제 구간의 끝(대기 → 건너뛴 대기 → 선택 → 건너뛴 선택). */
export function visibleOrder(
  serverIds: readonly string[], skipped: readonly string[], hidden: readonly string[], isOptional: IsOptional = NONE_OPTIONAL,
): string[] {
  const hide = new Set(hidden);
  const live = serverIds.filter((id) => !hide.has(id));
  const liveSet = new Set(live);
  const back = skipped.filter((id) => liveSet.has(id));
  const backSet = new Set(back);
  const ordered = [...live.filter((id) => !backSet.has(id)), ...back];
  return [...ordered.filter((id) => !isOptional(id)), ...ordered.filter((id) => isOptional(id))];
}

/** 건너뛴 목록에 id를 맨 뒤로(이미 있으면 옮긴다). */
export function skipToBack(skipped: readonly string[], id: string): string[] {
  return [...skipped.filter((x) => x !== id), id];
}

/** 무대가 기억하는 커서 — id가 우선, 없거나 사라졌으면 index 자리. */
export type StageCursor = { id: string | null; index: number };
export const START_CURSOR: StageCursor = { id: null, index: 0 };
type Cur = { id: string; index: number };

/** 지금 카드 — 빈 목록이면 null. */
export function resolveCursor(order: readonly string[], c: StageCursor): Cur | null {
  if (order.length === 0) return null;
  if (c.id != null) {
    const i = order.indexOf(c.id);
    if (i >= 0) return { id: c.id, index: i };
  }
  const index = Math.min(Math.max(c.index, 0), order.length - 1);
  return { id: order[index], index };
}

/** 지금 카드를 숨긴(결정) 뒤 서는 카드 — 같은 자리의 다음 카드, 끝이었으면 그 앞. id로 고정한다. */
export function cursorAfterHide(order: readonly string[], cur: Cur): StageCursor {
  const rest = order.filter((x) => x !== cur.id);
  if (rest.length === 0) return { id: null, index: 0 };
  const index = Math.min(cur.index, rest.length - 1);
  return { id: rest[index], index };
}

/**
 * 건너뛰기(j) 뒤의 커서 — 지금 카드는 제 구간의 끝으로 가고(visibleOrder), 같은 자리에 다음 카드가 선다(id로 고정).
 * 그 자리에 여전히 자기가 서면(구간의 마지막이었다) 다음 자리로, 맨 끝이었으면 처음으로 감는다 — 누를 때마다 다른 카드가 보인다.
 */
export function cursorAfterSkip(order: readonly string[], cur: Cur, isOptional: IsOptional = NONE_OPTIONAL): StageCursor {
  const rest = order.filter((x) => x !== cur.id);
  const firstOpt = rest.findIndex((x) => isOptional(x));
  const at = isOptional(cur.id) || firstOpt < 0 ? rest.length : firstOpt;
  const after = [...rest.slice(0, at), cur.id, ...rest.slice(at)];
  const index = after[cur.index] !== cur.id ? cur.index : cur.index + 1 < after.length ? cur.index + 1 : 0;
  return { id: after[index], index };
}

/**
 * 이전(k) — 보이는 순서에서 한 칸 앞. 처음 자리에서는 맨 뒤로 감는다(맨 뒤에는 건너뛴 카드가 건너뛴 순서대로 모여 있다 —
 * 처음 자리에서 j 뒤 k면 방금 건너뛴 카드가 돌아오지만, 그 밖의 자리에서는 바로 앞 카드다).
 */
export function cursorStep(order: readonly string[], index: number, delta: 1 | -1): StageCursor {
  if (order.length === 0) return START_CURSOR;
  const i = (index + delta + order.length) % order.length;
  return { id: order[i], index: i };
}

/** 흐름별 id 목록 맵에 더하기·빼기(숨김·건너뛰기 상태). 순수 — 새 객체를 낸다. */
export type StreamIds = Partial<Record<StreamKey, string[]>>;
export function addId(m: StreamIds, s: StreamKey, id: string): StreamIds {
  const cur = m[s] ?? [];
  return cur.includes(id) ? m : { ...m, [s]: [...cur, id] };
}
export function removeId(m: StreamIds, s: StreamKey, id: string): StreamIds {
  const cur = m[s] ?? [];
  return cur.includes(id) ? { ...m, [s]: cur.filter((x) => x !== id) } : m;
}

// ── 무대 상태와 전이(흐름별) ──────────────────────────────────────────────────────────────
/** 성공한 결정이 재조회를 기다리는 카드 — gen = 성공 시점의 서버 목록 세대(그보다 새 목록이 오면 그것이 결정 뒤의 재조회다). */
export type Settled = { id: string; gen: number };

/** 무대 상태 — 흐름별 숨김·건너뜀·커서·재조회 대기·오류 한 줄(결정 오류는 그 흐름에서만 보인다) + 되돌리기 오류(흐름 무관 —
 *  최근 결정 줄의 그 결정 아래에 선다). */
export type StageState = {
  hidden: StreamIds;
  skipped: StreamIds;
  cursors: Partial<Record<StreamKey, StageCursor>>;
  settled: Partial<Record<StreamKey, Settled[]>>;
  errors: Partial<Record<StreamKey, string>>;
  undoError: { seq: number; message: string } | null;
};
export const EMPTY_STAGE: StageState = { hidden: {}, skipped: {}, cursors: {}, settled: {}, errors: {}, undoError: null };

const withCursor = (s: StageState, k: StreamKey, c: StageCursor) => ({ ...s.cursors, [k]: c });
const withError = (s: StageState, k: StreamKey, e: string | null) => {
  const errors = { ...s.errors };
  if (e == null) delete errors[k]; else errors[k] = e;
  return errors;
};
const sameCursor = (a: StageCursor | undefined, b: StageCursor) => a != null && a.id === b.id && a.index === b.index;

/** 결정 보고 즉시(낙관) — 지금 카드를 숨기고 그 자리에 서는 카드로 커서를 고정, 그 흐름의 오류를 지운다. */
export function decideStart(s: StageState, k: StreamKey, order: readonly string[], cur: Cur): StageState {
  return { ...s, hidden: addId(s.hidden, k, cur.id), cursors: withCursor(s, k, cursorAfterHide(order, cur)), errors: withError(s, k, null) };
}
/**
 * 결정 실패 — 카드를 덱에 되돌린다(숨김 해제 — 자리는 서버 순서 그대로). landed = decideStart가 세운 커서.
 * 커서가 아직 그대로면(사용자가 넘기지 않았다) 실패한 카드를 지금 카드로 되돌리고, 사용자가 이미 다른 카드로 넘어갔으면
 * 커서는 건드리지 않고 오류 줄에 어느 카드인지(label) 적는다 — 보고 있는 카드가 바뀌어 읽지 않은 카드에 키가 가지 않게.
 */
export function decideFail(s: StageState, k: StreamKey, f: { at: Cur; landed: StageCursor; msg: string; label: string }): StageState {
  const hidden = removeId(s.hidden, k, f.at.id);
  if (sameCursor(s.cursors[k], f.landed)) {
    return {
      ...s, hidden, cursors: withCursor(s, k, { id: f.at.id, index: f.at.index }),
      errors: withError(s, k, `저장 실패 — 카드를 되돌렸습니다(${f.msg})`),
    };
  }
  return { ...s, hidden, errors: withError(s, k, `저장 실패: ${f.label} — 덱에 되돌렸습니다(${f.msg})`) };
}
/** 결정 성공 — 그 카드는 결정 뒤의 첫 재조회(gen보다 새 서버 목록)까지 숨긴 채 기다린다(serverArrived). */
export function decideSettled(s: StageState, k: StreamKey, id: string, gen: number): StageState {
  return { ...s, settled: { ...s.settled, [k]: [...(s.settled[k] ?? []).filter((x) => x.id !== id), { id, gen }] } };
}
/**
 * 서버 목록 도착(세대 gen) — 그보다 앞서 성공한 결정의 카드가 **여전히 목록에 있으면** 숨김에서 푼다(결정 뒤에도 서버가 계속
 * 싣는 카드 — 예: 다시 시도 뒤 처리 중인 복구 카드. 레일 수에는 있는데 카드로는 안 보이면 안 된다). 목록에서 빠졌으면 숨김은
 * 무해하게 남는다(visibleOrder가 서버에 없는 id를 무시). 결정 진행 중인 카드(settled 아님)는 건드리지 않는다.
 */
export function serverArrived(s: StageState, k: StreamKey, serverIds: readonly string[], gen: number): StageState {
  const pend = s.settled[k] ?? [];
  const due = pend.filter((x) => x.gen < gen);
  if (due.length === 0) return s;
  const live = new Set(serverIds);
  let hidden = s.hidden;
  for (const x of due) if (live.has(x.id)) hidden = removeId(hidden, k, x.id);
  return { ...s, hidden, settled: { ...s.settled, [k]: pend.filter((x) => x.gen >= gen) } };
}
/**
 * 되돌리기 성공 — 그 카드를 숨김·건너뜀·재조회 대기에서 풀어 덱에 돌려놓는다(자리는 서버 순서). 지금 보고 있는 카드는 바꾸지
 * 않는다(커서 그대로 — 최근 결정 줄이 "덱으로 돌아옴"이라 적는다). 그 결정의 되돌리기 오류는 지운다.
 */
export function undoDone(s: StageState, k: StreamKey, id: string, seq: number): StageState {
  return {
    ...s, hidden: removeId(s.hidden, k, id), skipped: removeId(s.skipped, k, id),
    settled: { ...s.settled, [k]: (s.settled[k] ?? []).filter((x) => x.id !== id) },
    undoError: s.undoError?.seq === seq ? null : s.undoError,
  };
}
/** 되돌리기 실패 — 흐름과 무관하게 최근 결정 줄의 그 결정(seq) 아래 한 줄(다른 흐름의 결정을 u로 되돌려도 보인다). */
export function undoFail(s: StageState, seq: number, msg: string): StageState {
  return { ...s, undoError: { seq, message: `되돌리지 못했습니다(${msg})` } };
}
/** 건너뛰기(j) — 제 구간의 끝으로(대기 카드는 선택 카드 앞). */
export function skipCurrent(s: StageState, k: StreamKey, order: readonly string[], cur: Cur, isOptional: IsOptional = NONE_OPTIONAL): StageState {
  return {
    ...s, skipped: { ...s.skipped, [k]: skipToBack(s.skipped[k] ?? [], cur.id) },
    cursors: withCursor(s, k, cursorAfterSkip(order, cur, isOptional)),
  };
}
/** 이전(k). */
export function stepPrev(s: StageState, k: StreamKey, order: readonly string[], cur: Cur): StageState {
  return { ...s, cursors: withCursor(s, k, cursorStep(order, cur.index, -1)) };
}

/** 최근 결정 — 새것이 위, 최대 RECENT_MAX. */
export function pushRecent<T>(list: readonly T[], entry: T, max: number = RECENT_MAX): T[] {
  return [entry, ...list].slice(0, max);
}
/** u 키가 되돌릴 결정 — 되돌리기가 있고 아직 되돌리지 않은 가장 최근 것. */
export function lastUndoable<T extends { undo?: unknown; undone?: boolean }>(list: readonly T[]): T | null {
  return list.find((e) => e.undo != null && e.undone !== true) ?? null;
}
/** 되돌린 결정 — 줄은 남기고 "덱으로 돌아옴"으로 표시한다(다시 되돌릴 수 없다). */
export function markUndone<T extends { seq: number; undone?: boolean }>(list: readonly T[], seq: number): T[] {
  return list.map((e) => (e.seq === seq ? { ...e, undone: true } : e));
}

/** 카드가 선언한 행동 → 무대가 그리는 행동(숫자 키·강조 확정). 4개 초과는 자른다. 강조는 1번만(기본 true). */
export type ShownAction = StageAction & { n: number; emphasized: boolean };
export function stageActions(actions: readonly StageAction[]): ShownAction[] {
  return actions.slice(0, ACTION_MAX).map((a, i) => ({ ...a, n: i + 1, emphasized: i === 0 && a.emphasis !== false }));
}

/**
 * "i / N" — 대기 카드와 선택 카드(대기 수 밖 — 계약 optional)를 따로 센다. 지금 카드가 대기면 대기 안의 자리 / 대기 수,
 * 선택이면 "선택 i / M". 레일 수(대기만 센다)와 N이 같은 말을 한다.
 */
export function stagePosition(order: readonly string[], isOptional: (id: string) => boolean, index: number): string {
  const id = order[index];
  const opt = isOptional(id);
  const section = order.filter((x) => isOptional(x) === opt);
  const label = `${section.indexOf(id) + 1} / ${section.length}`;
  return opt ? `선택 ${label}` : label;
}

/** h/l — 흐름 순서(STREAM_KEYS)에서 이웃. 끝에서는 반대 끝으로 감는다. */
export function neighborStream(s: StreamKey, delta: 1 | -1): StreamKey {
  const i = STREAM_KEYS.indexOf(s);
  return STREAM_KEYS[(i + delta + STREAM_KEYS.length) % STREAM_KEYS.length];
}

// ── local 행동 등록표(계약 registerLocal) ────────────────────────────────────────────────
/** 카드 id → (local 키 → 처리기). 무대가 ref 하나로 들고, Evidence가 마운트 동안 등록·정리한다. */
export type LocalRegistry = Map<string, Map<string, () => void>>;
/** 등록 — 해제 함수를 돌려준다(같은 처리기일 때만 지운다: 다시 마운트된 Evidence의 새 등록을 옛 정리가 지우지 않게). */
export function registerLocalIn(reg: LocalRegistry, cardId: string, key: string, handler: () => void): () => void {
  const m = reg.get(cardId) ?? new Map<string, () => void>();
  m.set(key, handler);
  reg.set(cardId, m);
  return () => {
    const cur = reg.get(cardId);
    if (cur?.get(key) !== handler) return;
    cur.delete(key);
    if (cur.size === 0) reg.delete(cardId);
  };
}
/** local 행동 실행 — 등록된 처리기가 있으면 부르고 true. */
export function runLocal(reg: LocalRegistry, cardId: string, key: string): boolean {
  const h = reg.get(cardId)?.get(key);
  if (!h) return false;
  h();
  return true;
}

export type StageKeyAction =
  | { kind: "next" }
  | { kind: "prev" }
  | { kind: "stream"; delta: 1 | -1 }
  | { kind: "act"; index: number; enter?: true }
  | { kind: "undo" }
  | { kind: "exit" };

/**
 * 키 행동이 그 행동을 실행해도 되는가 — Enter는 되돌릴 수 있는 행동만 확정한다(되돌릴 수 없는 것은 숫자 키·클릭만).
 * false면 무대는 아무것도 하지 않는다(preventDefault도 하지 않는다).
 */
export function allowsAct(a: Extract<StageKeyAction, { kind: "act" }>, action: { irreversible?: boolean }): boolean {
  return !(a.enter === true && action.irreversible === true);
}

export type StageKeyEvent = {
  key: string; target: KeyTargetLike;
  /** 물리 키(KeyboardEvent.code) — 한글 입력 상태에서 e.key가 "ㅓ"·"Process"일 때 글자 키를 읽는다. */
  code?: string;
  /** 키를 누르고 있어 자동 반복된 이벤트. */
  repeat?: boolean;
  metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean;
};

/** 글자 키의 물리 위치 — e.key가 라틴 글자가 아닐 때만 본다(Shift+J 같은 대문자는 그대로 무시). */
const CODE_LETTER: Record<string, string> = { KeyJ: "j", KeyK: "k", KeyH: "h", KeyL: "l", KeyU: "u" };

/**
 * 키 → 무대 행동. 입력 포커스·수정키 규칙은 journey-keys 한 벌(keyBelongsToTarget·hasCommandModifier):
 * 입력칸에서는 아무 키도 가로채지 않고, 버튼·링크 포커스의 Enter는 그 요소의 것이다.
 * 자동 반복은 행동(1~4·Enter)·되돌리기(u)를 내지 않는다 — 누르고 있는 동안 결정(되돌릴 수 없는 것 포함)이 연달아 나가지 않게.
 * 이동 키(j/k/h/l)의 반복은 그대로 통한다.
 */
export function stageKeyAction(e: StageKeyEvent): StageKeyAction | null {
  if (hasCommandModifier(e)) return null;
  if (keyBelongsToTarget(e.key, e.target)) return null;
  const key = /^[A-Za-z]$/.test(e.key) ? e.key : (CODE_LETTER[e.code ?? ""] ?? e.key);
  const a = keyToAction(key);
  if (a && e.repeat === true && (a.kind === "act" || a.kind === "undo")) return null;
  return a;
}

function keyToAction(key: string): StageKeyAction | null {
  switch (key) {
    case "j": return { kind: "next" };
    case "k": return { kind: "prev" };
    case "h": return { kind: "stream", delta: -1 };
    case "l": return { kind: "stream", delta: 1 };
    case "u": return { kind: "undo" };
    case "Escape": return { kind: "exit" };
    case "Enter": return { kind: "act", index: 0, enter: true };
    case "1": case "2": case "3": case "4": return { kind: "act", index: Number(key) - 1 };
    default: return null;
  }
}
