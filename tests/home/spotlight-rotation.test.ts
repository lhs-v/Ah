/**
 * 스포트라이트 회전의 순수 규칙(2026-10-02 스펙 §4) — 무대(spotlight-stage)의 타이머 동작을 렌더 없이 여기서 핀한다.
 *   다음 인덱스와 덱 끝 · 멈춤 조건 · 자동 전환 여부(환경) · aria-live · 노출 1회 ·
 *   덱 끝 교체(실패하면 지금 덱) · 그만 보기 뒤 가리킬 자리 · 링크·색·시각 표기.
 * (노출 문턱 2초는 kinds.SEEN_MIN_MS, po:nolog 판정은 app/no-log.ts 한 벌 — R6·R7·R26. 여기서 다시 만들지 않는다.)
 */
import { describe, it, expect } from "vitest";
import {
  FADE_IN_MS, FADE_OUT_MS,
  FEEDBACK_NOTE_MS,
  stepIndex, chainStep, isPaused, autoRotates, liveMode, takeUnseen, seenPlan,
  deckOnWrap, dropCard, restoreCard, stageEmpty, feedbackNote, cardHref, toneColor, timeLabel, showsTime,
  adoptServerDeck, DRAG_FOLLOW_MAX_PX, DRAG_FOLLOW_RATIO, dragArmed, dragOffset, SEEN_VISIBLE_RATIO, SWIPE_MIN_PX, swipeStep,
  TOOLTIP_DELAY_MS, anchorTipOpen,
} from "@/app/home/spotlight-rotation";
import * as rotation from "@/app/home/spotlight-rotation";
import { FAMILIES } from "@/spotlight/kinds";

const RUN = { auto: true, hover: false, focusVisible: false, hidden: false, fading: false, menuOpen: false, inView: true };
const NO_HIDDEN: ReadonlySet<string> = new Set();
const deck = ["a", "b", "c", "d"].map((id) => ({ id }));
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
const ids2 = (xs: string[]) => xs.map((id) => ({ id }));

describe("상수 — 스펙 §4", () => {
  it("페이드 들어올 때 150ms · 나갈 때 75ms", () => {
    expect(FADE_IN_MS).toBe(150);
    expect(FADE_OUT_MS).toBe(75);
  });
});

describe("stepIndex — 다음 인덱스와 덱 끝", () => {
  it("앞으로 가다 마지막 장을 넘으면 첫 장 + wrapped(덱을 다 보여 줬다)", () => {
    expect(stepIndex(0, 1, 4)).toEqual({ index: 1, wrapped: false });
    expect(stepIndex(2, 1, 4)).toEqual({ index: 3, wrapped: false });
    expect(stepIndex(3, 1, 4)).toEqual({ index: 0, wrapped: true });
  });
  it("뒤로 첫 장을 넘으면 마지막 장 — 덱 끝이 아니다(다음 덱을 부르지 않는다)", () => {
    expect(stepIndex(0, -1, 4)).toEqual({ index: 3, wrapped: false });
    expect(stepIndex(2, -1, 4)).toEqual({ index: 1, wrapped: false });
  });
  it("1장·0장은 회전이 없다(스펙 §4 — 후보 1장이면 회전 없음)", () => {
    expect(stepIndex(0, 1, 1)).toEqual({ index: 0, wrapped: false });
    expect(stepIndex(0, -1, 0)).toEqual({ index: 0, wrapped: false });
  });
});

describe("chainStep — 페이드(75ms) 안에 이어 누른 넘기기", () => {
  it("대기 중인 목표가 없으면 지금 자리에서 한 칸", () => {
    expect(chainStep(null, 1, 1, 4)).toEqual({ index: 2, wrapped: false });
  });
  it("대기 중인 목표에서 이어서 넘긴다 — 연속 '다음'이 한 칸만 넘어가지 않게(리뷰 M7)", () => {
    const one = chainStep(null, 1, 1, 4);
    expect(chainStep(one, 1, 1, 4)).toEqual({ index: 3, wrapped: false });
  });
  it("덱 끝을 넘으면 wrapped가 남는다 · 되돌아와 경계를 다시 넘으면 풀린다", () => {
    const over = chainStep(chainStep(null, 2, 1, 4), 2, 1, 4);
    expect(over).toEqual({ index: 0, wrapped: true });
    expect(chainStep(over, 2, 1, 4)).toEqual({ index: 1, wrapped: true });
    expect(chainStep(over, 2, -1, 4)).toEqual({ index: 3, wrapped: false });
  });
});

describe("dragOffset · dragArmed — 끌리는 동안의 반응(10-07 사용자: 약간의 상호작용)", () => {
  it("끈 거리의 1/3만 따라오고 최대 24px에서 멈춘다 · 방향을 지킨다", () => {
    expect(dragOffset(30, 0)).toBe(10);
    expect(dragOffset(-30, 0)).toBe(-10);
    expect(dragOffset(300, 0)).toBe(DRAG_FOLLOW_MAX_PX);
    expect(dragOffset(-300, 0)).toBe(-DRAG_FOLLOW_MAX_PX);
    expect(DRAG_FOLLOW_RATIO).toBeCloseTo(1 / 3);
  });
  it("세로가 더 큰 움직임(스크롤)·줄인 움직임·비정상 값은 0", () => {
    expect(dragOffset(30, 40)).toBe(0);
    expect(dragOffset(90, 0, true)).toBe(0);
    expect(dragOffset(Number.NaN, 0)).toBe(0);
  });
  it("문턱을 넘은 동안만 '놓으면 넘어간다' — swipeStep과 같은 판정", () => {
    expect(dragArmed(-SWIPE_MIN_PX, 0)).toBe(true);
    expect(dragArmed(-(SWIPE_MIN_PX - 1), 0)).toBe(false);
    expect(dragArmed(-SWIPE_MIN_PX, SWIPE_MIN_PX)).toBe(false);
  });
});

describe("swipeStep — 끌어서 넘기기(마우스·터치)", () => {
  it("문턱은 40px — 손가락 흔들림·클릭의 미세 이동보다 크고 카드 폭의 1/8 이하", () => {
    expect(SWIPE_MIN_PX).toBe(40);
  });
  it("왼쪽으로 끌면 다음(1), 오른쪽으로 끌면 이전(-1)", () => {
    expect(swipeStep(-SWIPE_MIN_PX, 0)).toBe(1);
    expect(swipeStep(-120, 10)).toBe(1);
    expect(swipeStep(SWIPE_MIN_PX, 0)).toBe(-1);
    expect(swipeStep(90, -20)).toBe(-1);
  });
  it("문턱 미만 · 세로가 가로 이상(스크롤 제스처) · 깨진 값은 null", () => {
    expect(swipeStep(-(SWIPE_MIN_PX - 1), 0)).toBeNull();
    expect(swipeStep(0, 0)).toBeNull();
    expect(swipeStep(-60, 60)).toBeNull();
    expect(swipeStep(-60, -80)).toBeNull();
    expect(swipeStep(Number.NaN, 0)).toBeNull();
  });
});

describe("anchorTipOpen — 요소에 붙은 말풍선 열림(종류 이름 · ⋯ 버튼이 한 판정을 나눠 쓴다, 카드 안 role=tooltip)", () => {
  const CLOSED = { hover: false, focusVisible: false, touch: false, menuOpen: false, dismissed: false };
  it("그 요소에 머문 마우스(TOOLTIP_DELAY_MS 400 — 지나가는 마우스에는 뜨지 않게) 또는 키보드 포커스면 연다", () => {
    expect(TOOLTIP_DELAY_MS).toBe(400);
    expect(anchorTipOpen(CLOSED)).toBe(false);
    expect(anchorTipOpen({ ...CLOSED, hover: true })).toBe(true);
    expect(anchorTipOpen({ ...CLOSED, focusVisible: true })).toBe(true);
  });
  it("터치 포인터 · ⋯ 메뉴 열림(겹치지 않게) · Esc로 닫음 — 하나라도 참이면 닫힌다", () => {
    expect(anchorTipOpen({ ...CLOSED, hover: true, touch: true })).toBe(false);
    expect(anchorTipOpen({ ...CLOSED, focusVisible: true, menuOpen: true })).toBe(false);
    expect(anchorTipOpen({ ...CLOSED, hover: true, dismissed: true })).toBe(false);
  });
  it("카드 전체 hover로 카드 아래 패널을 띄우던 판정(tooltipOpen)은 은퇴했다(10-07 — 아래 목록을 가렸다)", () => {
    expect("tooltipOpen" in rotation).toBe(false);
  });
});

describe("isPaused — 멈춤 조건", () => {
  it("환경이 자동 전환을 허용 + 방해 없음이면 돈다", () => {
    expect(isPaused(RUN)).toBe(false);
  });
  it("자동 없음 · 마우스 올림 · 키보드 포커스 · 탭 숨김 · 페이드 중 · ⋯ 메뉴 열림 — 하나라도 참이면 멈춘다", () => {
    expect(isPaused({ ...RUN, auto: false })).toBe(true);
    expect(isPaused({ ...RUN, hover: true })).toBe(true);
    expect(isPaused({ ...RUN, focusVisible: true })).toBe(true);
    expect(isPaused({ ...RUN, hidden: true })).toBe(true);
    expect(isPaused({ ...RUN, fading: true })).toBe(true);
    // 메뉴가 열린 채 카드가 바뀌면 메뉴가 갑자기 닫힌다(마우스가 메뉴 밖으로 나가도 열려 있는 동안은 선다).
    expect(isPaused({ ...RUN, menuOpen: true })).toBe(true);
  });
  it("카드가 화면 밖(inView false)이면 멈춘다 — 보이면 이어서", () => {
    expect(isPaused({ ...RUN, inView: false })).toBe(true);
    expect(isPaused({ ...RUN, inView: true })).toBe(false);
  });
});

describe("autoRotates — 자동 전환은 환경이 허용하는가 한 가지(멈춤 버튼 없음)", () => {
  it("2단·움직임 허용·2장 이상이면 돈다", () => {
    expect(autoRotates({ reducedMotion: false, twoColumn: true, deckSize: 3 })).toBe(true);
  });
  it("prefers-reduced-motion · 단일 열 · 1장 이하는 자동 전환 없음 — 수동 넘기기만", () => {
    expect(autoRotates({ reducedMotion: true, twoColumn: true, deckSize: 3 })).toBe(false);
    expect(autoRotates({ reducedMotion: false, twoColumn: false, deckSize: 3 })).toBe(false);
    expect(autoRotates({ reducedMotion: false, twoColumn: true, deckSize: 1 })).toBe(false);
    expect(autoRotates({ reducedMotion: false, twoColumn: true, deckSize: 0 })).toBe(false);
  });
  it("재생/멈춤 상태·진행 비율 함수는 은퇴했다(사용자 판단 — hover·포커스로 멈추고, 시간 막대는 재촉한다)", () => {
    for (const k of ["startsPlaying", "progressOf"]) expect({ k, present: k in rotation }).toEqual({ k, present: false });
  });
});

describe("liveMode", () => {
  it("자동 전환이 돌고 키보드 포커스가 없으면 off, 자동이 없는 환경이거나 키보드 포커스가 있으면 polite(APG Carousel)", () => {
    expect(liveMode({ auto: true, focusVisible: false })).toBe("off");
    expect(liveMode({ auto: false, focusVisible: false })).toBe("polite");
    expect(liveMode({ auto: true, focusVisible: true })).toBe("polite");
  });
});

describe("takeUnseen — 한 방문에 같은 카드는 한 번만", () => {
  it("처음이면 true(집합에 넣는다), 두 번째부터 false", () => {
    const sent = new Set<string>();
    expect(takeUnseen(sent, "a")).toBe(true);
    expect(takeUnseen(sent, "a")).toBe(false);
    expect(takeUnseen(sent, "b")).toBe(true);
    expect([...sent]).toEqual(["a", "b"]);
  });
});

describe("seenPlan — 노출 문턱(SEEN_MIN_MS)을 넘긴 카드에서 할 일", () => {
  const base = { cardId: "d", sent: new Set<string>(), noLog: false, index: 3, size: 4, hasNext: false, inView: true };
  it("처음 본 카드는 노출을 기록한다 · 이미 보냈거나 po:nolog면 기록하지 않는다", () => {
    expect(seenPlan({ ...base, index: 0 }).log).toBe(true);
    expect(seenPlan({ ...base, index: 0, sent: new Set(["d"]) }).log).toBe(false);
    expect(seenPlan({ ...base, index: 0, noLog: true }).log).toBe(false);
  });
  it("다음 덱은 마지막 장에서만, 그 장의 노출 기록 **뒤에** 받는다(I1 — 먼저 받으면 서버가 그 장을 안 본 카드로 채점해 다음 덱 첫 장으로 다시 준다)", () => {
    expect(seenPlan(base)).toEqual({ log: true, prefetch: true });
    // 기록을 안 보내는 창·이미 보낸 카드라도 마지막 장이면 문턱 뒤에 받는다(문턱 = 같은 기다림)
    expect(seenPlan({ ...base, noLog: true })).toEqual({ log: false, prefetch: true });
    expect(seenPlan({ ...base, sent: new Set(["d"]) })).toEqual({ log: false, prefetch: true });
  });
  it("화면 밖(뷰포트에 안 보임 — 단일 열에서는 접힌 아래)이면 노출도 다음 덱도 없다 — 보이는 동안만 2초를 센다", () => {
    expect(seenPlan({ ...base, inView: false })).toEqual({ log: false, prefetch: false });
    expect(seenPlan({ ...base, index: 0, inView: false }).log).toBe(false);
    // 보이는 기준 = 카드 면적의 절반(IAB/MRC 노출 기준)
    expect(SEEN_VISIBLE_RATIO).toBe(0.5);
  });
  it("마지막 장이 아니거나 · 이미 받아 뒀거나 · 1장이면 받지 않는다", () => {
    expect(seenPlan({ ...base, index: 2 }).prefetch).toBe(false);
    expect(seenPlan({ ...base, hasNext: true }).prefetch).toBe(false);
    expect(seenPlan({ ...base, index: 0, size: 1 }).prefetch).toBe(false);
  });
});

describe("deckOnWrap — 덱 끝 교체", () => {
  const opts = { lastShownId: null, hidden: NO_HIDDEN };
  it("받아 둔 덱이 있으면 그것, 없거나 비었으면 지금 덱을 다시 돈다", () => {
    const fetched = [{ id: "x" }, { id: "y" }];
    expect(ids(deckOnWrap(deck, fetched, opts))).toEqual(["x", "y"]);
    expect(deckOnWrap(deck, null, opts)).toBe(deck);
    expect(deckOnWrap(deck, [], opts)).toBe(deck);
  });
  it("받은 덱의 첫 장이 방금 본 카드면 뒤로 돌린다 — 같은 카드가 연달아 뜨지 않게(I1)", () => {
    const fetched = [{ id: "d" }, { id: "x" }, { id: "y" }];
    expect(ids(deckOnWrap(deck, fetched, { ...opts, lastShownId: "d" }))).toEqual(["x", "y", "d"]);
    expect(ids(deckOnWrap(deck, fetched, { ...opts, lastShownId: "x" }))).toEqual(["d", "x", "y"]);
  });
  it("그 한 장뿐인 덱이면 그대로", () => {
    expect(ids(deckOnWrap(deck, [{ id: "d" }], { ...opts, lastShownId: "d" }))).toEqual(["d"]);
  });
  it("이 방문에 그만 보기 한 카드는 받은 덱에서 거른다(I2) · 거르고 비면 지금 덱", () => {
    const hidden = new Set(["x"]);
    expect(ids(deckOnWrap(deck, [{ id: "x" }, { id: "y" }], { ...opts, hidden }))).toEqual(["y"]);
    expect(deckOnWrap(deck, [{ id: "x" }], { ...opts, hidden })).toBe(deck);
    // 거른 뒤 첫 장이 방금 본 카드여도 뒤로 돈다
    expect(ids(deckOnWrap(deck, [{ id: "x" }, { id: "d" }, { id: "y" }], { lastShownId: "d", hidden }))).toEqual(["y", "d"]);
  });
});

describe("dropCard — 그만 보기 뒤 가리킬 자리", () => {
  it("지금 카드보다 앞 카드가 빠지면 한 칸 당겨 지금 카드를 그대로 가리킨다", () => {
    const r = dropCard(deck, 2, "a");
    expect(ids(r.deck)).toEqual(["b", "c", "d"]);
    expect(r.deck[r.index].id).toBe("c");
  });
  it("지금 카드가 빠지면 같은 자리 = 다음 카드", () => {
    const r = dropCard(deck, 2, "c");
    expect(ids(r.deck)).toEqual(["a", "b", "d"]);
    expect(r.deck[r.index].id).toBe("d");
  });
  it("뒤 카드가 빠지면 자리 그대로 · 마지막 장이 빠지면 첫 장으로", () => {
    expect(dropCard(deck, 2, "d").index).toBe(2);
    const last = dropCard(deck, 3, "d");
    expect(last.deck[last.index].id).toBe("a");
  });
  it("모르는 id는 그대로(같은 배열) · 한 장뿐이면 빈 덱", () => {
    const same = dropCard(deck, 1, "zz");
    expect(same.deck).toBe(deck);
    expect(same.index).toBe(1);
    expect(dropCard([{ id: "a" }], 0, "a")).toEqual({ deck: [], index: 0 });
  });
});

describe("restoreCard — 그만 보기가 저장되지 못했을 때 되돌린다", () => {
  it("지금 자리에 끼워 그 카드를 가리킨다(실패 문구를 그 카드 메타 줄에 띄우려고)", () => {
    const r = restoreCard(ids2(["a", "b", "d"]), 2, { id: "c" });
    expect(ids(r.deck)).toEqual(["a", "b", "c", "d"]);
    expect(r.index).toBe(2);
  });
  it("자리가 덱 끝을 넘으면 끝에 · 빈 덱이면 그 한 장", () => {
    expect(restoreCard(ids2(["a"]), 5, { id: "c" })).toEqual({ deck: ids2(["a", "c"]), index: 1 });
    expect(restoreCard([], 0, { id: "c" })).toEqual({ deck: [{ id: "c" }], index: 0 });
  });
  it("이미 있으면 그대로(같은 배열) — 그 카드를 가리킨다", () => {
    const d = ids2(["a", "c"]);
    expect(restoreCard(d, 0, { id: "c" })).toEqual({ deck: d, index: 1 });
    expect(restoreCard(d, 0, { id: "c" }).deck).toBe(d);
  });
});

describe("stageEmpty — 그만 보기로 덱이 다 빠졌다(목록 = 덱이라 무대가 그릴 것이 없다 → 서버에 다시 그리게)", () => {
  it("덱이 비어야 참", () => {
    expect(stageEmpty([])).toBe(true);
    expect(stageEmpty(ids2(["a"]))).toBe(false);
  });
});

describe("adoptServerDeck — 그만 보기로 비운 무대가 서버의 새 덱을 받는다(router.refresh 뒤 같은 자리의 같은 부품)", () => {
  it("지금 덱이 비었고 받은 덱이 있으면 받은 덱(이 방문에 숨긴 카드는 거른다)", () => {
    expect(ids(adoptServerDeck([], ids2(["a", "b"]), NO_HIDDEN)!)).toEqual(["a", "b"]);
    expect(ids(adoptServerDeck([], ids2(["a", "b"]), new Set(["a"]))!)).toEqual(["b"]);
  });
  it("지금 덱이 남아 있거나 · 받은 덱이 비었거나 · 거르고 나니 비면 null(그대로 둔다)", () => {
    expect(adoptServerDeck(ids2(["x"]), ids2(["a"]), NO_HIDDEN)).toBeNull();
    expect(adoptServerDeck([], [], NO_HIDDEN)).toBeNull();
    expect(adoptServerDeck([], ids2(["a"]), new Set(["a"]))).toBeNull();
  });
});

describe("feedbackNote — 조절 결과 한 줄(메타 줄 자리, 새 색 없음)", () => {
  it("성공: 더 = 확인 · 덜 = 확인(뒤에 다음 카드로) · 그만 보기 = 문구 없음(카드가 사라지는 것이 결과)", () => {
    expect(feedbackNote("more", true)).toEqual({ text: "이 종류를 더 자주 보여 줍니다", tone: "muted" });
    expect(feedbackNote("less", true)).toEqual({ text: "이 종류를 덜 보여 줍니다", tone: "muted" });
    expect(feedbackNote("dismiss", true)).toBeNull();
  });
  it("실패: 셋 다 --err 한 줄", () => {
    for (const a of ["less", "more", "dismiss"] as const) {
      expect(feedbackNote(a, false)).toEqual({ text: "조절을 저장하지 못했습니다", tone: "err" });
    }
  });
  it("문구는 몇 초 보인다 — 노출 문턱(2초)보다 길게", () => {
    expect(FEEDBACK_NOTE_MS).toBeGreaterThan(2000);
    expect(FEEDBACK_NOTE_MS).toBeLessThanOrEqual(5000);
  });
});

describe("표기 규칙 — 링크 · 증감 색 · 시각", () => {
  it("내부 경로는 홈을 복귀처로 싣고(해시·쿼리 보존), 바깥 주소는 그대로", () => {
    expect(cardHref("/papers/p1")).toBe("/papers/p1?from=%2F");
    expect(cardHref("/concepts/x#def")).toBe("/concepts/x?from=%2F#def");
    expect(cardHref("/a?b=1")).toBe("/a?b=1&from=%2F");
    expect(cardHref("https://www.semanticscholar.org/paper/1")).toBe("https://www.semanticscholar.org/paper/1");
  });
  it("증감 색은 기존 변수(--ok·--err)", () => {
    expect(toneColor("up")).toBe("var(--ok)");
    expect(toneColor("down")).toBe("var(--err)");
  });
  it("시각 — 마운트 전(now null)·깨진 값은 비우고, 아니면 fmtRecent 한 벌(가까우면 상대·멀면 날짜) + title 절대", () => {
    const now = new Date("2026-10-02T12:00:00").getTime();
    const w = (occurredAt: string) => ({ occurredAt, family: "world" as const });
    expect(timeLabel(w("2026-10-02T09:00:00.000Z"), null)).toEqual({ text: "", title: undefined });
    expect(timeLabel(w("not-a-date"), now)).toEqual({ text: "", title: undefined });
    expect(timeLabel(w(new Date("2026-10-02T09:00:00").toISOString()), now)).toEqual({ text: "3시간 전", title: "10-02 09:00" });
    expect(timeLabel(w(new Date("2026-09-22T09:00:00").toISOString()), now).text).toBe("09-22");
  });
  it("시각은 서재가 바뀜·바깥 변화 갈래만 — 발견(잡이 계산한 시각이라 뜻이 없다)·내 기록(근거 조각이 연도까지 날짜를 말한다)은 비운다", () => {
    const now = new Date("2026-10-02T12:00:00").getTime();
    const at = new Date("2026-10-02T11:26:00").toISOString();
    for (const family of ["discovery", "mine"] as const) {
      expect(timeLabel({ occurredAt: at, family }, now)).toEqual({ text: "", title: undefined });
    }
    for (const family of ["library", "world"] as const) {
      expect(timeLabel({ occurredAt: at, family }, now).text).toBe("34분 전");
    }
    // 판정 한 곳(showsTime) — 갈래 넷 전부
    expect(FAMILIES.filter(showsTime)).toEqual(["library", "world"]);
  });
});
