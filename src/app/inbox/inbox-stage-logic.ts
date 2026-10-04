/**
 * 인박스 무대 순수 로직(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §3) — 카드 순서·다음/이전·지금 카드·결정·되돌리기의 상태 전이·
 * 결정 이력·"i / N"·행동 선언 → 무대 행동·← → 키·local 행동 등록표.
 * 무대(inbox-stage.tsx)는 이 함수들로 상태를 옮기고 화면만 그린다. 테스트: tests/inbox/stage-logic.test.ts.
 *
 * 순서 모델: 서버가 준 순서(serverIds)에서 숨긴 것(결정 중·결정됨)을 빼고 대기 카드 → 선택 카드로 세운다. 순서는 바꾸지
 * 않는다 — 다음/이전은 커서만 한 칸 옮긴다(끝에서는 반대 끝으로 감는다, 스펙 H9 "다음/이전으로 넘긴다").
 * 지금 카드는 id로 기억한다 — 결정·다음/이전 뒤에도 **그때 화면에 서는 카드의 id**로 고정해서, 재조회로 서버 순서가 바뀌어도
 * 보던 카드가 다른 카드로 바뀌지 않는다(읽지 않은 카드를 판정하지 않게). 그 id가 사라졌을 때만(다른 곳에서 판정)
 * 같은 자리의 카드로 잇는다. 결정 실패·되돌리기로 카드가 덱에 돌아와도 사용자가 이미 다른 카드를 보고 있으면 커서는 그대로다.
 * 커서·숨김은 이번 방문 동안만 산다(무대 상태 — 저장하지 않는다, 스펙 H9 "미루기 없음").
 * 결정한 카드는 방문 동안 숨김에 남는다 — 재조회에 서버 목록에 남아 있어도 다시 서지 않는다(결정 전에 출발한 재조회가 결정 뒤에
 * 도착하면 방금 처리한 카드가 다시 서서 두 번째 판정이 나갈 수 있다). 덱에 돌아오는 길은 결정 실패와 되돌리기뿐이다.
 */
import { hasCommandModifier, keyBelongsToTarget, type KeyTargetLike } from "@/app/journey/journey-keys";
import type { StreamKey } from "@/inbox/streams";
import type { StageAction } from "./stage-contract";

/** 최근 결정 줄 상한(스펙 H5 "최대 10개"). */
export const RECENT_MAX = 10;
/** 행동 상한(스펙 H4 "행동 2~4개"). */
export const ACTION_MAX = 4;

/** 선택 카드 판정(계약 optional) — 없으면 전부 대기. */
export type IsOptional = (id: string) => boolean;
const NONE_OPTIONAL: IsOptional = () => false;

/** 보이는 순서 = 서버 순서 − 숨김, 대기 카드 → 선택 카드(각 구간 안은 서버 순서 그대로). */
export function visibleOrder(serverIds: readonly string[], hidden: readonly string[], isOptional: IsOptional = NONE_OPTIONAL): string[] {
  const hide = new Set(hidden);
  const live = serverIds.filter((id) => !hide.has(id));
  return [...live.filter((id) => !isOptional(id)), ...live.filter((id) => isOptional(id))];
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
 * 다음(+1)·이전(−1) — 보이는 순서에서 한 칸. 끝에서는 반대 끝으로 감는다. 대기·선택 구간 경계도 순서대로 넘어간다
 * ("3 / 3" 다음은 "선택 1 / M"). id로 고정한다.
 */
export function cursorStep(order: readonly string[], index: number, delta: 1 | -1): StageCursor {
  if (order.length === 0) return START_CURSOR;
  const i = (index + delta + order.length) % order.length;
  return { id: order[i], index: i };
}

/** 흐름별 id 목록 맵에 더하기·빼기(숨김 상태). 순수 — 새 객체를 낸다. */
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
/** 무대 상태 — 흐름별 숨김·커서·오류 한 줄(결정 오류는 그 흐름에서만 보인다) + 되돌리기 오류(흐름 무관 —
 *  최근 결정 줄의 그 결정 아래에 선다). */
export type StageState = {
  hidden: StreamIds;
  cursors: Partial<Record<StreamKey, StageCursor>>;
  errors: Partial<Record<StreamKey, string>>;
  undoError: { seq: number; message: string } | null;
};
export const EMPTY_STAGE: StageState = { hidden: {}, cursors: {}, errors: {}, undoError: null };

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
 * 커서는 건드리지 않고 오류 줄에 어느 카드인지(label) 적는다 — 보고 있던 카드가 눈앞에서 바뀌지 않게.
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
/**
 * 되돌리기 성공 — 그 카드를 숨김에서 풀어 덱에 돌려놓는다(자리는 서버 순서). 지금 보고 있는 카드는 바꾸지
 * 않는다(커서 그대로 — 최근 결정 줄이 "덱으로 돌아옴"이라 적는다). 그 결정의 되돌리기 오류는 지운다.
 */
export function undoDone(s: StageState, k: StreamKey, id: string, seq: number): StageState {
  return { ...s, hidden: removeId(s.hidden, k, id), undoError: s.undoError?.seq === seq ? null : s.undoError };
}
/** 되돌리기 실패 — 흐름과 무관하게 최근 결정 줄의 그 결정(seq) 아래 한 줄(다른 흐름에서 그 결정을 되돌려도 보인다). */
export function undoFail(s: StageState, seq: number, msg: string): StageState {
  return { ...s, undoError: { seq, message: `되돌리지 못했습니다(${msg})` } };
}
/** 다음(+1)·이전(−1) — 그 흐름의 커서만 한 칸(순서는 그대로). */
export function moveCard(s: StageState, k: StreamKey, order: readonly string[], cur: Cur, delta: 1 | -1): StageState {
  return { ...s, cursors: withCursor(s, k, cursorStep(order, cur.index, delta)) };
}

/** 최근 결정 — 새것이 위, 최대 RECENT_MAX. */
export function pushRecent<T>(list: readonly T[], entry: T, max: number = RECENT_MAX): T[] {
  return [entry, ...list].slice(0, max);
}
/** 되돌린 결정 — 줄은 남기고 "덱으로 돌아옴"으로 표시한다(다시 되돌릴 수 없다). */
export function markUndone<T extends { seq: number; undone?: boolean }>(list: readonly T[], seq: number): T[] {
  return list.map((e) => (e.seq === seq ? { ...e, undone: true } : e));
}

/** 카드가 선언한 행동 → 무대가 그리는 행동(강조 확정). 4개 초과는 자른다. 강조는 첫 행동만(기본 true). */
export type ShownAction = StageAction & { emphasized: boolean };
export function stageActions(actions: readonly StageAction[]): ShownAction[] {
  return actions.slice(0, ACTION_MAX).map((a, i) => ({ ...a, emphasized: i === 0 && a.emphasis !== false }));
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

/** 무대가 받는 키 행동 — 카드 넘기기뿐이다. 판정은 클릭으로만, 되돌리기는 최근 결정 줄의 [되돌리기]로만
 *  (10-04 써 본 뒤 사용자 결정 — 이 규모에서 판정 단축키·키 안내는 읽을 것만 늘린다). */
export type StageKeyAction = { kind: "next" } | { kind: "prev" };

export type StageKeyEvent = {
  key: string; target: KeyTargetLike;
  metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean;
};

/**
 * 키 → 무대 행동: → 다음 카드 · ← 이전 카드(화면에 적지 않는다). 입력 포커스·수정키 규칙은 journey-keys 한 벌
 * (keyBelongsToTarget·hasCommandModifier) — 입력칸·select·contenteditable에서는 가로채지 않는다(커서 이동이 그 칸의 것).
 * 자동 반복은 그대로 통한다 — 누르고 있으면 카드가 넘어갈 뿐 판정은 나가지 않는다.
 */
export function stageKeyAction(e: StageKeyEvent): StageKeyAction | null {
  if (hasCommandModifier(e)) return null;
  if (keyBelongsToTarget(e.key, e.target)) return null;
  if (e.key === "ArrowRight") return { kind: "next" };
  if (e.key === "ArrowLeft") return { kind: "prev" };
  return null;
}
