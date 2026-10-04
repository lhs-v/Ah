/**
 * 인박스 무대 순수 로직(스펙 §3) — 카드 순서·건너뛰기는 맨 뒤로·지금 카드·결정 이력(최대 10)·행동 선언 → 숫자 키·
 * 키 → 무대 행동(입력 포커스·수정키 규칙은 journey-keys 한 벌).
 */
import { describe, it, expect } from "vitest";
import {
  ACTION_MAX, RECENT_MAX, START_CURSOR, addId, cursorAfterSkip, cursorStep, keyAllowed, lastUndoable, neighborStream,
  positionLabel, pushRecent, removeId, resolveCursor, skipToBack, stageActions, stageKeyAction, visibleOrder,
} from "@/app/inbox/inbox-stage-logic";
import { STREAM_KEYS } from "@/inbox/streams";
import type { StageAction } from "@/app/inbox/stage-contract";

const el = (tagName: string, extra: Record<string, unknown> = {}) => ({ tagName, isContentEditable: false, ...extra });
const key = (k: string, target: ReturnType<typeof el> | null = el("DIV"), mods: Record<string, boolean> = {}) =>
  stageKeyAction({ key: k, target, ...mods });

describe("visibleOrder — 서버 순서 − 숨김, 건너뛴 것은 건너뛴 순서대로 맨 뒤", () => {
  it("숨김을 빼고 건너뛴 것을 뒤로", () => {
    expect(visibleOrder(["a", "b", "c", "d"], [], [])).toEqual(["a", "b", "c", "d"]);
    expect(visibleOrder(["a", "b", "c", "d"], ["b", "a"], ["c"])).toEqual(["d", "b", "a"]);
  });
  it("서버 목록에서 사라진 건너뜀·숨김은 무해하다(재조회 뒤)", () => {
    expect(visibleOrder(["b", "c"], ["a"], ["z"])).toEqual(["b", "c"]);
  });
  it("skipToBack — 이미 건너뛴 것을 또 건너뛰면 다시 맨 뒤로", () => {
    expect(skipToBack(["a", "b"], "a")).toEqual(["b", "a"]);
    expect(skipToBack([], "x")).toEqual(["x"]);
  });
});

describe("커서 — id 우선, 사라졌으면 같은 자리", () => {
  it("빈 목록은 null", () => {
    expect(resolveCursor([], START_CURSOR)).toBeNull();
  });
  it("id가 살아 있으면 그 카드(목록이 바뀌어도 같은 카드)", () => {
    expect(resolveCursor(["x", "a", "b"], { id: "a", index: 0 })).toEqual({ id: "a", index: 1 });
  });
  it("id가 사라졌으면(결정) 같은 자리의 카드 = 다음 카드, 끝을 넘으면 마지막", () => {
    expect(resolveCursor(["a", "c"], { id: "b", index: 1 })).toEqual({ id: "c", index: 1 });
    expect(resolveCursor(["a"], { id: null, index: 5 })).toEqual({ id: "a", index: 0 });
  });
  it("건너뛰기(j): 같은 자리에 다음 카드 — 마지막 자리면 처음으로 감는다", () => {
    const before = ["a", "b", "c"];
    const after = visibleOrder(before, skipToBack([], "a"), []);
    expect(after).toEqual(["b", "c", "a"]);
    expect(resolveCursor(after, cursorAfterSkip(before, 0))).toEqual({ id: "b", index: 0 });
    expect(cursorAfterSkip(before, 2)).toEqual({ id: null, index: 0 });
  });
  it("이전(k): 한 칸 앞, 처음에서는 맨 뒤(= 방금 건너뛴 카드)", () => {
    expect(cursorStep(["b", "c", "a"], 0, -1)).toEqual({ id: "a", index: 2 });
    expect(cursorStep(["b", "c", "a"], 2, -1)).toEqual({ id: "c", index: 1 });
    expect(cursorStep([], 0, -1)).toEqual(START_CURSOR);
  });
  it("i / N", () => {
    expect(positionLabel(2, 29)).toBe("3 / 29");
  });
});

describe("흐름별 id 맵", () => {
  it("더하기는 중복 없이, 빼기는 없는 것을 건드리지 않는다(같은 객체)", () => {
    const m = addId({}, "citation", "a");
    expect(m).toEqual({ citation: ["a"] });
    expect(addId(m, "citation", "a")).toBe(m);
    expect(removeId(m, "citation", "a")).toEqual({ citation: [] });
    expect(removeId(m, "venue", "a")).toBe(m);
  });
});

describe("최근 결정", () => {
  it("새것이 위, 최대 10", () => {
    let xs: { seq: number; undo?: () => void }[] = [];
    for (let i = 1; i <= 12; i++) xs = pushRecent(xs, { seq: i });
    expect(RECENT_MAX).toBe(10);
    expect(xs.map((x) => x.seq)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  });
  it("u = 되돌리기가 있는 가장 최근 결정", () => {
    const undo = () => {};
    type E = { seq: number; undo?: () => void };
    expect(lastUndoable<E>([{ seq: 3 }, { seq: 2, undo }, { seq: 1, undo }])).toEqual({ seq: 2, undo });
    expect(lastUndoable<E>([{ seq: 1 }])).toBeNull();
  });
});

describe("행동 선언 → 무대 행동", () => {
  const act = (label: string, extra: Partial<StageAction> = {}): StageAction => ({ label, run: () => "local", ...extra });
  it("배열 순서 = 숫자 키, 강조는 1번만(2번 이후의 emphasis는 무시)", () => {
    const shown = stageActions([act("맞다"), act("아니다", { emphasis: true })]);
    expect(shown.map((a) => [a.n, a.label, a.emphasized])).toEqual([[1, "맞다", true], [2, "아니다", false]]);
  });
  it("1번 강조는 끌 수 있다", () => {
    expect(stageActions([act("지정", { emphasis: false })])[0].emphasized).toBe(false);
  });
  it("4개를 넘으면 자른다", () => {
    expect(stageActions(["1", "2", "3", "4", "5"].map((l) => act(l)))).toHaveLength(ACTION_MAX);
  });
});

describe("흐름 이동(h/l)", () => {
  it("STREAM_KEYS 순서의 이웃, 끝에서는 감는다", () => {
    expect(neighborStream("author", 1)).toBe("alias");
    expect(neighborStream("author", -1)).toBe("repair");
    expect(neighborStream(STREAM_KEYS[0], -1)).toBe(STREAM_KEYS[STREAM_KEYS.length - 1]);
    expect(neighborStream(STREAM_KEYS[STREAM_KEYS.length - 1], 1)).toBe(STREAM_KEYS[0]);
  });
});

describe("stageKeyAction", () => {
  it("키 표", () => {
    expect(key("j")).toEqual({ kind: "next" });
    expect(key("k")).toEqual({ kind: "prev" });
    expect(key("h")).toEqual({ kind: "stream", delta: -1 });
    expect(key("l")).toEqual({ kind: "stream", delta: 1 });
    expect(key("1")).toEqual({ kind: "act", index: 0 });
    expect(key("4")).toEqual({ kind: "act", index: 3 });
    expect(key("Enter")).toEqual({ kind: "act", index: 0 });
    expect(key("u")).toEqual({ kind: "undo" });
    expect(key("Escape")).toEqual({ kind: "exit" });
    expect(key("5")).toBeNull();
    expect(key("x")).toBeNull();
  });
  it("입력·textarea·select·contenteditable 포커스 중에는 아무 키도 가로채지 않는다", () => {
    for (const t of [el("INPUT"), el("TEXTAREA"), el("SELECT"), el("DIV", { isContentEditable: true })]) {
      for (const k of ["j", "1", "Enter", "u", "Escape", "h"]) expect(key(k, t)).toBeNull();
    }
  });
  it("버튼·링크 포커스의 Enter는 그 요소의 것 — 숫자 키·j는 통한다", () => {
    for (const t of [el("BUTTON"), el("A")]) {
      expect(key("Enter", t)).toBeNull();
      expect(key("1", t)).toEqual({ kind: "act", index: 0 });
      expect(key("j", t)).toEqual({ kind: "next" });
    }
  });
  it("⌘·Ctrl·Alt 조합은 전역 단축키의 몫", () => {
    expect(key("k", el("DIV"), { metaKey: true })).toBeNull();
    expect(key("1", el("DIV"), { ctrlKey: true })).toBeNull();
    expect(key("l", el("DIV"), { altKey: true })).toBeNull();
  });
  it("문서 자체 포커스(target 없음)는 정상", () => {
    expect(key("j", null)).toEqual({ kind: "next" });
  });
});

describe("모드별 키", () => {
  it("cards는 전부, handoff는 흐름·나가기, passthrough는 흐름만(여정 큐가 j/k/Enter/Esc를 쓴다)", () => {
    const all = ["j", "k", "h", "1", "u", "Escape"].map((k) => key(k)!);
    expect(all.every((a) => keyAllowed(a, "cards"))).toBe(true);
    expect(all.filter((a) => keyAllowed(a, "handoff")).map((a) => a.kind)).toEqual(["stream", "exit"]);
    expect(all.filter((a) => keyAllowed(a, "passthrough")).map((a) => a.kind)).toEqual(["stream"]);
  });
});
