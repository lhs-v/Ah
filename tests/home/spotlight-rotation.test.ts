/**
 * 스포트라이트 회전의 순수 규칙(2026-10-02 스펙 §4) — 무대(spotlight-stage)의 타이머 동작을 렌더 없이 여기서 핀한다.
 *   다음 인덱스와 덱 끝 · 멈춤 조건 · 처음부터 정지 · aria-live · 진행 비율 · 노출 1회 ·
 *   덱 끝 교체(실패하면 지금 덱) · 그만 보기 뒤 가리킬 자리 · 링크·색·시각 표기.
 * (노출 문턱 2초는 kinds.SEEN_MIN_MS, po:nolog 판정은 app/no-log.ts 한 벌 — R6·R7·R26. 여기서 다시 만들지 않는다.)
 */
import { describe, it, expect } from "vitest";
import {
  FADE_IN_MS, FADE_OUT_MS,
  stepIndex, isPaused, startsPlaying, liveMode, progressOf, takeUnseen,
  deckOnWrap, dropCard, cardHref, toneColor, timeLabel,
} from "@/app/home/spotlight-rotation";

const RUN = { playing: true, hover: false, focusVisible: false, hidden: false, fading: false };
const deck = ["a", "b", "c", "d"].map((id) => ({ id }));
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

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

describe("isPaused — 멈춤 조건", () => {
  it("자동 전환 켜짐 + 방해 없음이면 돈다", () => {
    expect(isPaused(RUN)).toBe(false);
  });
  it("꺼짐 · 마우스 올림 · 키보드 포커스 · 탭 숨김 · 페이드 중 — 하나라도 참이면 멈춘다", () => {
    expect(isPaused({ ...RUN, playing: false })).toBe(true);
    expect(isPaused({ ...RUN, hover: true })).toBe(true);
    expect(isPaused({ ...RUN, focusVisible: true })).toBe(true);
    expect(isPaused({ ...RUN, hidden: true })).toBe(true);
    expect(isPaused({ ...RUN, fading: true })).toBe(true);
  });
});

describe("startsPlaying — 처음부터 정지", () => {
  it("2단·움직임 허용·2장 이상이면 돈다", () => {
    expect(startsPlaying({ reducedMotion: false, twoColumn: true, deckSize: 3 })).toBe(true);
  });
  it("prefers-reduced-motion · 단일 열 · 1장 이하는 처음부터 정지(WCAG 2.2.2)", () => {
    expect(startsPlaying({ reducedMotion: true, twoColumn: true, deckSize: 3 })).toBe(false);
    expect(startsPlaying({ reducedMotion: false, twoColumn: false, deckSize: 3 })).toBe(false);
    expect(startsPlaying({ reducedMotion: false, twoColumn: true, deckSize: 1 })).toBe(false);
    expect(startsPlaying({ reducedMotion: false, twoColumn: true, deckSize: 0 })).toBe(false);
  });
});

describe("liveMode · progressOf", () => {
  it("회전 중엔 off, 멈추면 polite(APG Carousel)", () => {
    expect(liveMode(false)).toBe("off");
    expect(liveMode(true)).toBe("polite");
  });
  it("진행 비율은 0~1로 자른다 · 장당 시간이 0 이하면 끝난 것으로 본다", () => {
    expect(progressOf(0, 8000)).toBe(0);
    expect(progressOf(4000, 8000)).toBe(0.5);
    expect(progressOf(9000, 8000)).toBe(1);
    expect(progressOf(-5, 8000)).toBe(0);
    expect(progressOf(10, 0)).toBe(1);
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

describe("deckOnWrap — 덱 끝 교체", () => {
  it("받아 둔 덱이 있으면 그것, 없거나 비었으면 지금 덱을 다시 돈다", () => {
    const fetched = [{ id: "x" }];
    expect(deckOnWrap(deck, fetched)).toBe(fetched);
    expect(deckOnWrap(deck, null)).toBe(deck);
    expect(deckOnWrap(deck, [])).toBe(deck);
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
    expect(timeLabel("2026-10-02T09:00:00.000Z", null)).toEqual({ text: "", title: undefined });
    expect(timeLabel("not-a-date", now)).toEqual({ text: "", title: undefined });
    expect(timeLabel(new Date("2026-10-02T09:00:00").toISOString(), now)).toEqual({ text: "3시간 전", title: "10-02 09:00" });
    expect(timeLabel(new Date("2026-09-22T09:00:00").toISOString(), now).text).toBe("09-22");
  });
});
