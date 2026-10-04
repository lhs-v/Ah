/**
 * 인박스 무대 순수 로직(스펙 §3) — 카드 순서·건너뛰기는 맨 뒤로·지금 카드(id 고정)·결정·되돌리기의 상태 전이·결정 이력(최대 10)·
 * "i / N"(대기·선택 구간)·행동 선언 → 숫자 키·local 행동 등록표·키 → 무대 행동(입력 포커스·수정키 규칙은 journey-keys 한 벌,
 * 자동 반복·한글 입력 상태)·나가는 곳.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  ACTION_MAX, EMPTY_STAGE, RECENT_MAX, START_CURSOR, addId, cursorAfterHide, cursorAfterSkip, cursorStep, decideFail, decideStart,
  keyAllowed, lastUndoable, neighborStream, pushRecent, registerLocalIn, removeId, resolveCursor, runLocal, skipCurrent, skipToBack,
  stageActions, stageKeyAction, stagePosition, stepPrev, undoDone, undoFail, visibleOrder, type LocalRegistry, type StageState,
} from "@/app/inbox/inbox-stage-logic";
import { exitTarget } from "@/app/inbox/stage-parts";
import { STREAM_KEYS } from "@/inbox/streams";
import type { StageAction, StageResult } from "@/app/inbox/stage-contract";

const el = (tagName: string, extra: Record<string, unknown> = {}) => ({ tagName, isContentEditable: false, ...extra });
const key = (k: string, target: ReturnType<typeof el> | null = el("DIV"), mods: Record<string, unknown> = {}) =>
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

describe("커서 — id 고정, 사라졌을 때만 같은 자리", () => {
  it("빈 목록은 null", () => {
    expect(resolveCursor([], START_CURSOR)).toBeNull();
  });
  it("id가 살아 있으면 그 카드(목록이 바뀌어도 같은 카드)", () => {
    expect(resolveCursor(["x", "a", "b"], { id: "a", index: 0 })).toEqual({ id: "a", index: 1 });
  });
  it("id가 사라졌으면(다른 곳에서 판정) 같은 자리의 카드, 끝을 넘으면 마지막", () => {
    expect(resolveCursor(["a", "c"], { id: "b", index: 1 })).toEqual({ id: "c", index: 1 });
    expect(resolveCursor(["a"], { id: null, index: 5 })).toEqual({ id: "a", index: 0 });
  });
  it("결정 뒤 커서는 그 자리에 서는 카드의 id — 재조회로 서버 순서가 바뀌어도 그 카드가 남는다", () => {
    const c = cursorAfterHide(["a", "b", "c"], { id: "a", index: 0 });
    expect(c).toEqual({ id: "b", index: 0 });
    expect(resolveCursor(["c", "b"], c)).toEqual({ id: "b", index: 1 }); // 재조회 순서가 c, b여도 b
    expect(cursorAfterHide(["a", "b"], { id: "b", index: 1 })).toEqual({ id: "a", index: 0 }); // 끝이면 그 앞
    expect(cursorAfterHide(["a"], { id: "a", index: 0 })).toEqual({ id: null, index: 0 });
  });
  it("건너뛰기(j): 같은 자리에 다음 카드(id 고정) — 마지막 자리면 처음으로 감는다", () => {
    const before = ["a", "b", "c"];
    expect(visibleOrder(before, skipToBack([], "a"), [])).toEqual(["b", "c", "a"]);
    expect(cursorAfterSkip(before, { id: "a", index: 0 })).toEqual({ id: "b", index: 0 });
    expect(cursorAfterSkip(before, { id: "c", index: 2 })).toEqual({ id: "a", index: 0 });
  });
  it("이전(k): 한 칸 앞, 처음 자리에서는 맨 뒤(건너뛴 카드가 모인 곳)", () => {
    expect(cursorStep(["b", "c", "a"], 0, -1)).toEqual({ id: "a", index: 2 });
    expect(cursorStep(["b", "c", "a"], 2, -1)).toEqual({ id: "c", index: 1 });
    expect(cursorStep([], 0, -1)).toEqual(START_CURSOR);
  });
});

describe("상태 전이 — 낙관 숨김 → 성공/실패 → 되돌린 카드 복귀", () => {
  const order = ["a", "b", "c"];
  const cur = { id: "a", index: 0 };
  const view = (s: StageState, server = order) =>
    resolveCursor(visibleOrder(server, s.skipped.citation ?? [], s.hidden.citation ?? []), s.cursors.citation ?? START_CURSOR);

  it("결정 즉시: 카드를 숨기고 다음 카드(id 고정), 그 흐름의 오류는 지운다", () => {
    const s0: StageState = { ...EMPTY_STAGE, errors: { citation: "옛 오류", venue: "출처 오류" } };
    const s1 = decideStart(s0, "citation", order, cur);
    expect(s1.hidden.citation).toEqual(["a"]);
    expect(view(s1)).toEqual({ id: "b", index: 0 });
    expect(s1.errors).toEqual({ venue: "출처 오류" }); // 오류는 흐름별
  });
  it("성공 뒤 재조회(그 카드가 서버에서 빠짐)에도 보던 카드 그대로", () => {
    const s1 = decideStart(EMPTY_STAGE, "citation", order, cur);
    expect(view(s1, ["c", "b"])).toEqual({ id: "b", index: 1 });
  });
  it("실패: 카드를 제자리로(지금 카드로) + 오류 한 줄", () => {
    const s2 = decideFail(decideStart(EMPTY_STAGE, "citation", order, cur), "citation", cur, "pending 상태의 해당 쌍 없음");
    expect(s2.hidden.citation).toEqual([]);
    expect(view(s2)).toEqual({ id: "a", index: 0 });
    expect(s2.errors.citation).toBe("저장 실패 — 카드를 되돌렸습니다(pending 상태의 해당 쌍 없음)");
  });
  it("되돌리기 성공: 숨김·건너뜀을 풀고 그 카드가 지금 카드 — 재조회가 다시 싣기 전에는 같은 자리의 카드", () => {
    let s = decideStart(EMPTY_STAGE, "citation", order, cur);
    s = skipCurrent(s, "citation", ["b", "c"], { id: "b", index: 0 });
    s = undoDone(s, "citation", "a");
    expect(s.hidden.citation).toEqual([]);
    expect(view(s, ["b", "c"])).toEqual({ id: "c", index: 0 }); // 서버가 아직 a를 안 실었다 — 자리 0(b는 건너뛴 맨 뒤)
    expect(view(s, ["a", "b", "c"])).toEqual({ id: "a", index: 0 });
  });
  it("되돌리기 실패: 그 결정의 흐름에 오류 한 줄", () => {
    expect(undoFail(EMPTY_STAGE, "venue", "not_found").errors).toEqual({ venue: "되돌리지 못했습니다(not_found)" });
  });
  it("건너뛰기·이전", () => {
    const s = skipCurrent(EMPTY_STAGE, "citation", order, cur);
    expect(view(s)).toEqual({ id: "b", index: 0 });
    expect(view(stepPrev(s, "citation", ["b", "c", "a"], { id: "b", index: 0 }))).toEqual({ id: "a", index: 2 });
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

describe("i / N — 대기 구간과 선택 구간을 따로 센다", () => {
  const opt = (id: string) => id.startsWith("o");
  it("대기 카드는 대기 안의 자리 / 대기 수", () => {
    expect(stagePosition(["a", "b", "c", "o1", "o2"], opt, 2)).toBe("3 / 3");
  });
  it("선택 카드는 '선택 i / M'", () => {
    expect(stagePosition(["a", "o1", "o2"], opt, 2)).toBe("선택 2 / 2");
    expect(stagePosition(["o1"], opt, 0)).toBe("선택 1 / 1");
  });
  it("선택 칸이 없는 흐름은 전부 대기", () => {
    expect(stagePosition(["a", "b"], () => false, 0)).toBe("1 / 2");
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
  const ok = (): Promise<StageResult> => Promise.resolve({ ok: true, summary: "" });
  const act = (label: string, extra: Partial<{ emphasis: boolean }> = {}): StageAction => ({ label, run: ok, ...extra });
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
  it("local 행동은 local 키를 그대로 싣는다", () => {
    expect(stageActions([{ label: "다른 프로필", local: "other" }])[0]).toMatchObject({ n: 1, local: "other" });
  });
});

describe("local 행동 등록표(계약 registerLocal)", () => {
  it("카드 id·키로 등록하고 부른다, 해제하면 사라진다", () => {
    const reg: LocalRegistry = new Map();
    const calls: string[] = [];
    const off = registerLocalIn(reg, "card-1", "other", () => calls.push("focus"));
    expect(runLocal(reg, "card-1", "other")).toBe(true);
    expect(runLocal(reg, "card-2", "other")).toBe(false); // 다른 카드의 행동은 이 카드의 처리기를 부르지 않는다
    off();
    expect(runLocal(reg, "card-1", "other")).toBe(false);
    expect(reg.size).toBe(0);
    expect(calls).toEqual(["focus"]);
  });
  it("옛 정리가 다시 마운트된 Evidence의 새 등록을 지우지 않는다", () => {
    const reg: LocalRegistry = new Map();
    const calls: string[] = [];
    const offOld = registerLocalIn(reg, "c", "k", () => calls.push("old"));
    registerLocalIn(reg, "c", "k", () => calls.push("new"));
    offOld();
    runLocal(reg, "c", "k");
    expect(calls).toEqual(["new"]);
  });
});

describe("흐름 이동(h/l)·나가는 곳", () => {
  it("STREAM_KEYS 순서의 이웃, 끝에서는 감는다", () => {
    expect(neighborStream("author", 1)).toBe("alias");
    expect(neighborStream("author", -1)).toBe("repair");
    expect(neighborStream(STREAM_KEYS[0], -1)).toBe(STREAM_KEYS[STREAM_KEYS.length - 1]);
    expect(neighborStream(STREAM_KEYS[STREAM_KEYS.length - 1], 1)).toBe(STREAM_KEYS[0]);
  });
  it("Esc·백링크 = 받은 ?from, 없으면 홈", () => {
    expect(exitTarget("/status")).toBe("/status");
    expect(exitTarget(null)).toBe("/");
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/inbox/page.tsx"), "utf8");
    expect(page).toContain("exitTarget(from)"); // 백링크가 무대 Esc와 같은 함수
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
  it("자동 반복은 행동·되돌리기를 내지 않는다 — 이동은 그대로", () => {
    for (const k of ["1", "2", "Enter", "u"]) expect(key(k, el("DIV"), { repeat: true })).toBeNull();
    expect(key("j", el("DIV"), { repeat: true })).toEqual({ kind: "next" });
    expect(key("l", el("DIV"), { repeat: true })).toEqual({ kind: "stream", delta: 1 });
  });
  it("한글 입력 상태(e.key가 자모·Process)에서도 j/k/h/l/u는 물리 키로", () => {
    expect(key("ㅓ", el("DIV"), { code: "KeyJ" })).toEqual({ kind: "next" });
    expect(key("Process", el("DIV"), { code: "KeyK" })).toEqual({ kind: "prev" });
    expect(key("ㅗ", el("DIV"), { code: "KeyH" })).toEqual({ kind: "stream", delta: -1 });
    expect(key("ㅣ", el("DIV"), { code: "KeyL" })).toEqual({ kind: "stream", delta: 1 });
    expect(key("ㅕ", el("DIV"), { code: "KeyU" })).toEqual({ kind: "undo" });
    expect(key("ㅕ", el("DIV"), { code: "KeyU", repeat: true })).toBeNull();
    expect(key("ㅁ", el("DIV"), { code: "KeyA" })).toBeNull();
  });
  it("라틴 글자는 e.key가 이긴다 — Shift+J(대문자)는 물리 키로 j가 되지 않는다", () => {
    expect(key("J", el("DIV"), { code: "KeyJ" })).toBeNull();
  });
  it("한글 입력 상태라도 입력칸 포커스면 가로채지 않는다", () => {
    expect(key("ㅓ", el("INPUT"), { code: "KeyJ" })).toBeNull();
  });
  it("문서 자체 포커스(target 없음)는 정상", () => {
    expect(key("j", null)).toEqual({ kind: "next" });
  });
});

describe("모드별 키", () => {
  it("cards는 전부, handoff는 흐름·나가기만", () => {
    const all = ["j", "k", "h", "1", "u", "Escape"].map((k) => key(k)!);
    expect(all.every((a) => keyAllowed(a, "cards"))).toBe(true);
    expect(all.filter((a) => keyAllowed(a, "handoff")).map((a) => a.kind)).toEqual(["stream", "exit"]);
  });
});
