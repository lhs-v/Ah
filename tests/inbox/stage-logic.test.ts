/**
 * 인박스 무대 순수 로직(스펙 §3) — 카드 순서·건너뛰기는 맨 뒤로·지금 카드(id 고정)·결정·되돌리기의 상태 전이·결정 이력(최대 10)·
 * "i / N"(대기·선택 구간)·행동 선언 → 숫자 키·local 행동 등록표·키 → 무대 행동(입력 포커스·수정키 규칙은 journey-keys 한 벌,
 * 자동 반복·한글 입력 상태)·나가는 곳.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  ACTION_MAX, EMPTY_STAGE, RECENT_MAX, START_CURSOR, addId, allowsAct, cursorAfterHide, cursorAfterSkip, cursorStep, decideFail,
  decideSettled, decideStart, lastUndoable, markUndone, neighborStream, pushRecent, registerLocalIn, removeId, resolveCursor, runLocal,
  serverArrived, skipCurrent, skipToBack, stageActions, stageKeyAction, stagePosition, stepPrev, undoDone, undoFail, visibleOrder,
  type LocalRegistry, type StageState,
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
  it("건너뛴 대기 카드는 대기 구간의 끝(선택 카드 앞), 건너뛴 선택 카드는 맨 끝", () => {
    const opt = (id: string) => id.startsWith("o");
    expect(visibleOrder(["a", "b", "o1", "o2"], ["a"], [], opt)).toEqual(["b", "a", "o1", "o2"]);
    expect(visibleOrder(["a", "b", "o1", "o2"], ["o1", "a"], [], opt)).toEqual(["b", "a", "o2", "o1"]);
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
  it("건너뛰기(j) — 선택 카드가 있으면 대기 카드는 대기 구간 끝으로, 커서는 그 순서의 같은 자리(자기면 다음)", () => {
    const opt = (id: string) => id.startsWith("o");
    const order = ["a", "b", "o1"];
    expect(cursorAfterSkip(order, { id: "a", index: 0 }, opt)).toEqual({ id: "b", index: 0 });
    // 대기 구간의 마지막(b)을 건너뛰면 그 자리에 b가 그대로 서므로 다음 자리(선택 카드)로
    expect(cursorAfterSkip(["a", "b", "o1"], { id: "b", index: 1 }, opt)).toEqual({ id: "o1", index: 2 });
    // 맨 끝(선택)이면 처음으로 감는다
    expect(cursorAfterSkip(["a", "b", "o1"], { id: "o1", index: 2 }, opt)).toEqual({ id: "a", index: 0 });
    // 상태 전이로 — 건너뛴 a는 선택 카드 앞에 선다
    const s = skipCurrent(EMPTY_STAGE, "citation", order, { id: "a", index: 0 }, opt);
    const seen = visibleOrder(order, s.skipped.citation ?? [], [], opt);
    expect(seen).toEqual(["b", "a", "o1"]);
    expect(resolveCursor(seen, s.cursors.citation ?? START_CURSOR)).toEqual({ id: "b", index: 0 });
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
  const landed = cursorAfterHide(order, cur);
  it("실패(아직 넘기지 않음): 카드를 제자리로(지금 카드로) + 오류 한 줄", () => {
    const s2 = decideFail(decideStart(EMPTY_STAGE, "citation", order, cur), "citation", { at: cur, landed, msg: "pending 상태의 해당 쌍 없음", label: "A → B" });
    expect(s2.hidden.citation).toEqual([]);
    expect(view(s2)).toEqual({ id: "a", index: 0 });
    expect(s2.errors.citation).toBe("저장 실패 — 카드를 되돌렸습니다(pending 상태의 해당 쌍 없음)");
  });
  it("실패(이미 다른 카드로 넘어감): 커서는 그대로, 실패한 카드는 원래 순서 자리로 덱에 돌아오고 오류 줄에 카드 이름", () => {
    let s = decideStart(EMPTY_STAGE, "citation", order, cur); // b가 선다
    s = skipCurrent(s, "citation", ["b", "c"], { id: "b", index: 0 }); // 사용자가 j — c를 본다
    s = decideFail(s, "citation", { at: cur, landed, msg: "500", label: "A → B" });
    expect(view(s)).toEqual({ id: "c", index: 1 }); // 보던 c 그대로(a가 앞에 돌아와 자리만 밀림)
    expect(visibleOrder(order, s.skipped.citation ?? [], s.hidden.citation ?? [])).toEqual(["a", "c", "b"]);
    expect(s.errors.citation).toBe("저장 실패: A → B — 덱에 되돌렸습니다(500)");
  });
  it("실패(그 사이 다른 결정으로 넘어감)도 커서를 옮기지 않는다", () => {
    let s = decideStart(EMPTY_STAGE, "citation", order, cur); // a 결정 중, b가 선다
    s = decideStart(s, "citation", ["b", "c"], { id: "b", index: 0 }); // b 결정 중, c가 선다
    s = decideFail(s, "citation", { at: cur, landed, msg: "x", label: "A" });
    expect(view(s)).toEqual({ id: "c", index: 1 });
  });
  it("되돌리기 성공: 숨김·건너뜀을 풀어 덱에 돌려놓고, 보고 있는 카드는 바꾸지 않는다", () => {
    let s = decideStart(EMPTY_STAGE, "citation", order, cur); // b가 선다
    s = undoDone(s, "citation", "a", 1);
    expect(s.hidden.citation).toEqual([]);
    expect(view(s, ["b", "c"])).toEqual({ id: "b", index: 0 }); // 서버가 아직 a를 안 실었다
    expect(view(s, ["a", "b", "c"])).toEqual({ id: "b", index: 1 }); // a가 원래 자리로 돌아와도 보던 b 그대로
  });
  it("되돌리기 성공: 덱이 비어 있었으면(커서 id 없음) 돌아온 카드가 선다", () => {
    let s = decideStart(EMPTY_STAGE, "citation", ["a"], { id: "a", index: 0 });
    s = undoDone(s, "citation", "a", 1);
    expect(view(s, ["a"])).toEqual({ id: "a", index: 0 });
  });
  it("되돌리기 실패: 흐름과 무관하게 그 결정(seq) 아래 한 줄 — 결정 흐름의 오류 칸은 건드리지 않는다, 성공하면 지운다", () => {
    const s = undoFail(EMPTY_STAGE, 7, "not_found");
    expect(s.undoError).toEqual({ seq: 7, message: "되돌리지 못했습니다(not_found)" });
    expect(s.errors).toEqual({});
    expect(undoDone(s, "venue", "p", 7).undoError).toBeNull();
    expect(undoDone(s, "venue", "p", 8).undoError).toEqual(s.undoError); // 다른 결정의 성공은 그 오류를 지우지 않는다
  });
  it("서버 재조회분에 여전히 있는 카드는 감춤에서 푼다(결정 성공 뒤의 재조회만 — 옛 journey-view 핀)", () => {
    let s = decideStart(EMPTY_STAGE, "repair", ["r1", "r2"], { id: "r1", index: 0 });
    // 결정 진행 중에는 새 목록이 와도 숨긴 채(진행 중·실패 복귀 로직은 그대로)
    expect(serverArrived(s, "repair", ["r1", "r2"], 2).hidden.repair).toEqual(["r1"]);
    s = decideSettled(s, "repair", "r1", 2); // 세대 2에서 성공
    // 성공 시점의 목록(세대 2)으로는 풀지 않는다 — 그보다 새 목록이 결정 뒤의 재조회다
    expect(serverArrived(s, "repair", ["r1", "r2"], 2).hidden.repair).toEqual(["r1"]);
    const after = serverArrived(s, "repair", ["r1", "r2"], 3); // 재조회에도 r1이 있다(예: 다시 시도 → 처리 중)
    expect(after.hidden.repair).toEqual([]);
    expect(after.settled.repair).toEqual([]);
    expect(resolveCursor(visibleOrder(["r1", "r2"], [], after.hidden.repair ?? []), after.cursors.repair ?? START_CURSOR))
      .toEqual({ id: "r2", index: 1 }); // 보던 카드는 그대로, r1은 덱에 다시 선다
    const gone = serverArrived(s, "repair", ["r2"], 3); // 재조회에서 빠졌으면 숨김은 무해하게 남는다
    expect(gone.hidden.repair).toEqual(["r1"]);
    expect(gone.settled.repair).toEqual([]);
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
  it("되돌린 결정은 줄이 남고(덱으로 돌아옴) u의 대상에서 빠진다", () => {
    const undo = () => {};
    type E = { seq: number; undo?: () => void; undone?: boolean };
    const xs = markUndone<E>([{ seq: 2, undo }, { seq: 1, undo }], 2);
    expect(xs).toEqual([{ seq: 2, undo, undone: true }, { seq: 1, undo }]);
    expect(lastUndoable(xs)).toEqual({ seq: 1, undo });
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
    expect(key("Enter")).toEqual({ kind: "act", index: 0, enter: true });
    expect(key("u")).toEqual({ kind: "undo" });
    expect(key("Escape")).toEqual({ kind: "exit" });
    expect(key("5")).toBeNull();
    expect(key("x")).toBeNull();
  });
  it("Enter = 1번(되돌릴 수 있을 때만) — 되돌릴 수 없는 행동은 숫자 키·클릭만", () => {
    const enter = { kind: "act", index: 0, enter: true } as const;
    const one = { kind: "act", index: 0 } as const;
    expect(allowsAct(enter, { irreversible: true })).toBe(false);
    expect(allowsAct(enter, {})).toBe(true);
    expect(allowsAct(one, { irreversible: true })).toBe(true);
    const src = fs.readFileSync(path.join(process.cwd(), "src/app/inbox/inbox-stage.tsx"), "utf8");
    expect(src).toContain("if (!allowsAct(a, act)) return false;"); // preventDefault도 하지 않는다(run이 false)
    expect(src).toContain("1번(되돌릴 수 있을 때)"); // 키 안내가 사실대로
  });
  it("입력·textarea·select·contenteditable 포커스 중에는 아무 키도 가로채지 않는다", () => {
    for (const t of [el("INPUT"), el("TEXTAREA"), el("SELECT"), el("DIV", { isContentEditable: true })]) {
      for (const k of ["j", "1", "Enter", "u", "Escape", "h"]) expect(key(k, t)).toBeNull();
    }
  });
  it("버튼·링크 포커스의 Enter는 그 요소의 것 — 숫자 키·j는 통한다", () => {
    for (const t of [el("BUTTON"), el("A")]) {
      expect(key("Enter", t)).toBeNull();
      expect(key("1", t)).toEqual({ kind: "act", index: 0 }); // 숫자 키에는 enter 표지가 없다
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
