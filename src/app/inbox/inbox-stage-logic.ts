/**
 * 인박스 무대 순수 로직(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §3) — 카드 순서·건너뛰기·지금 카드·결정 이력·키 → 행동.
 * 무대(inbox-stage.tsx)는 이 함수들로 상태를 옮기고 화면만 그린다. 테스트: tests/inbox/stage-logic.test.ts.
 *
 * 순서 모델: 서버가 준 순서(serverIds)에서 숨긴 것(결정 중·결정됨)을 빼고, 건너뛴 것은 건너뛴 순서대로 맨 뒤에 둔다.
 * 지금 카드는 id로 기억하고(목록이 바뀌어도 같은 카드), 그 id가 사라졌으면(결정·재조회) 같은 자리의 카드로 잇는다.
 * 건너뛰기·숨김은 이번 방문 동안만 산다(무대 상태 — 저장하지 않는다, 스펙 H9 "미루기 없음").
 */
import { hasCommandModifier, keyBelongsToTarget, type KeyTargetLike } from "@/app/journey/journey-keys";
import { STREAM_KEYS, type StreamKey } from "@/inbox/streams";
import type { StageAction } from "./stage-contract";

/** 최근 결정 줄 상한(스펙 H5 "최대 10개"). */
export const RECENT_MAX = 10;
/** 행동 상한 — 숫자 키 1~4(스펙 H4 "행동 2~4개"). */
export const ACTION_MAX = 4;

/** 보이는 순서 = 서버 순서 − 숨김, 건너뛴 것은 건너뛴 순서대로 맨 뒤. */
export function visibleOrder(serverIds: readonly string[], skipped: readonly string[], hidden: readonly string[]): string[] {
  const hide = new Set(hidden);
  const live = serverIds.filter((id) => !hide.has(id));
  const liveSet = new Set(live);
  const back = skipped.filter((id) => liveSet.has(id));
  const backSet = new Set(back);
  return [...live.filter((id) => !backSet.has(id)), ...back];
}

/** 건너뛴 목록에 id를 맨 뒤로(이미 있으면 옮긴다). */
export function skipToBack(skipped: readonly string[], id: string): string[] {
  return [...skipped.filter((x) => x !== id), id];
}

/** 무대가 기억하는 커서 — id가 우선, 없거나 사라졌으면 index 자리. */
export type StageCursor = { id: string | null; index: number };
export const START_CURSOR: StageCursor = { id: null, index: 0 };

/** 지금 카드 — 빈 목록이면 null. */
export function resolveCursor(order: readonly string[], c: StageCursor): { id: string; index: number } | null {
  if (order.length === 0) return null;
  if (c.id != null) {
    const i = order.indexOf(c.id);
    if (i >= 0) return { id: c.id, index: i };
  }
  const index = Math.min(Math.max(c.index, 0), order.length - 1);
  return { id: order[index], index };
}

/**
 * 건너뛰기(j) 뒤의 커서 — 지금 카드는 맨 뒤로 가고, 같은 자리에 다음 카드가 선다.
 * 마지막 자리였으면(맨 뒤로 보내도 그대로) 처음으로 감는다 — 누를 때마다 다른 카드가 보인다.
 */
export function cursorAfterSkip(orderBefore: readonly string[], index: number): StageCursor {
  return { id: null, index: index >= orderBefore.length - 1 ? 0 : index };
}

/** 이전(k) — 한 칸 앞, 처음이면 맨 뒤(= 방금 건너뛴 카드)로 감는다. */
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

/** 최근 결정 — 새것이 위, 최대 RECENT_MAX. */
export function pushRecent<T>(list: readonly T[], entry: T, max: number = RECENT_MAX): T[] {
  return [entry, ...list].slice(0, max);
}
/** u 키가 되돌릴 결정 — 되돌리기가 있는 가장 최근 것. */
export function lastUndoable<T extends { undo?: unknown }>(list: readonly T[]): T | null {
  return list.find((e) => e.undo != null) ?? null;
}

/** 카드가 선언한 행동 → 무대가 그리는 행동(숫자 키·강조 확정). 4개 초과는 자른다. 강조는 1번만(기본 true). */
export type ShownAction = StageAction & { n: number; emphasized: boolean };
export function stageActions(actions: readonly StageAction[]): ShownAction[] {
  return actions.slice(0, ACTION_MAX).map((a, i) => ({ ...a, n: i + 1, emphasized: i === 0 && a.emphasis !== false }));
}

/** h/l — 흐름 순서(STREAM_KEYS)에서 이웃. 끝에서는 반대 끝으로 감는다. */
export function neighborStream(s: StreamKey, delta: 1 | -1): StreamKey {
  const i = STREAM_KEYS.indexOf(s);
  return STREAM_KEYS[(i + delta + STREAM_KEYS.length) % STREAM_KEYS.length];
}

/** "i / N" — 지금 카드의 자리와 보이는 카드 수. */
export function positionLabel(index: number, total: number): string {
  return `${index + 1} / ${total}`;
}

export type StageKeyAction =
  | { kind: "next" }
  | { kind: "prev" }
  | { kind: "stream"; delta: 1 | -1 }
  | { kind: "act"; index: number }
  | { kind: "undo" }
  | { kind: "exit" };

export type StageKeyEvent = { key: string; target: KeyTargetLike; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean };

/**
 * 키 → 무대 행동. 입력 포커스·수정키 규칙은 journey-keys 한 벌(keyBelongsToTarget·hasCommandModifier):
 * 입력칸에서는 아무 키도 가로채지 않고, 버튼·링크 포커스의 Enter는 그 요소의 것이다.
 */
export function stageKeyAction(e: StageKeyEvent): StageKeyAction | null {
  if (hasCommandModifier(e)) return null;
  if (keyBelongsToTarget(e.key, e.target)) return null;
  switch (e.key) {
    case "j": return { kind: "next" };
    case "k": return { kind: "prev" };
    case "h": return { kind: "stream", delta: -1 };
    case "l": return { kind: "stream", delta: 1 };
    case "u": return { kind: "undo" };
    case "Escape": return { kind: "exit" };
    case "Enter": return { kind: "act", index: 0 };
    case "1": case "2": case "3": case "4": return { kind: "act", index: Number(e.key) - 1 };
    default: return null;
  }
}

/**
 * 무대 모드별로 받는 키.
 *   cards       카드 무대 — 전부
 *   handoff     아직 카드가 없는 흐름의 임시 안내(기존 처리 화면 링크) — 흐름 이동·나가기만
 *   passthrough 기존 화면을 감싼 흐름(수집 복구 — 여정 큐가 j/k/Enter/Esc를 쓴다) — 흐름 이동만
 */
export type StageMode = "cards" | "handoff" | "passthrough";
export function keyAllowed(a: StageKeyAction, mode: StageMode): boolean {
  if (mode === "cards") return true;
  if (a.kind === "stream") return true;
  return mode === "handoff" && a.kind === "exit";
}
