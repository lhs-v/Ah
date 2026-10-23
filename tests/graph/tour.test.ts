/**
 * 관측 기록 순회 reducer(지도 UX 스펙 2026-10-23 §1 — src/graph/tour.ts). 시간은 인자라 가짜 시계로 민다.
 *   유휴 IDLE 뒤 시작 · DWELL 뒤 다음 · 별 0 세션 건너뜀 · 시드 마지막 · 손 대면 멈춤(줄 유지) → 다시 유휴면 다음부터 ·
 *   고정 · 고정 중 줄 = 목록 · 빈 곳 해제 · 선택/검색/리플레이/시트 중 시작 안 함(도는 줄 거둠) · 움직임 줄이기 ·
 *   초기 성도 차례 = 별자리 없이 DWELL/2(tourLook).
 */
import { describe, it, expect } from "vitest";
import { tourInit, tourLook, tourOrder, tourReducer, tourTimes, SEED_DWELL_MUL, type TourEvent, type TourState } from "@/graph/tour";
import { MOTION, motionOf } from "@/graph/motion";

const IDLE = MOTION.IDLE, DWELL = MOTION.DWELL;
const order = ["s3", "s2", "s1"];
const tick = (now: number, lastInput = 0, blocked = false, o: string[] = order): TourEvent =>
  ({ type: "tick", now, lastInput, order: o, blocked, idleMs: IDLE, dwellMs: DWELL });
const run = (s: TourState, ...es: TourEvent[]) => es.reduce(tourReducer, s);

describe("tourOrder", () => {
  const sessions = [
    { id: "s0", kind: "seed" as const, paperIds: ["a", "b"] },
    { id: "s1", kind: "chat" as const, paperIds: ["c"] },
    { id: "s2", kind: "chat" as const, paperIds: ["gone"] },  // 지도에 보이는 별 0(재관측·미해결만·내린 별)
    { id: "s3", kind: "recommend" as const, paperIds: ["d", "e"] },
  ];
  it("최신 → 과거 · 별 0 세션 건너뜀 · 시드는 마지막", () => {
    expect(tourOrder(sessions, new Set(["a", "b", "c", "d", "e"]))).toEqual(["s3", "s1", "s0"]);
  });
  it("보이는 별이 하나도 없으면 빈 순서", () => {
    expect(tourOrder(sessions, new Set())).toEqual([]);
  });
});

describe("tourReducer", () => {
  it("유휴 IDLE 전에는 그대로(같은 객체 — 다시 그리지 않음), IDLE 뒤 맨 위(최신)부터 시작", () => {
    const s0 = tourInit();
    expect(tourReducer(s0, tick(IDLE - 1))).toBe(s0);
    const s1 = tourReducer(s0, tick(IDLE));
    expect(s1).toMatchObject({ sid: "s3", running: true, startedAt: IDLE, at: IDLE });
  });
  it("DWELL 뒤 다음 기록 · 끝에서 처음으로 돈다", () => {
    let s = tourReducer(tourInit(), tick(IDLE));
    expect(tourReducer(s, tick(IDLE + DWELL - 1))).toBe(s);
    s = tourReducer(s, tick(IDLE + DWELL));
    expect(s).toMatchObject({ sid: "s2", running: true, at: IDLE + DWELL });
    s = run(s, tick(IDLE + 2 * DWELL), tick(IDLE + 3 * DWELL));
    expect(s.sid).toBe("s3");
  });
  it("손 대면 멈춤 — 줄은 남고 흐림만 풀린다 · 다시 유휴 IDLE이면 멈춘 다음 기록부터", () => {
    let s = tourReducer(tourInit(), tick(IDLE));
    s = tourReducer(s, tick(IDLE + 100, IDLE + 50));
    expect(s).toMatchObject({ sid: "s3", running: false });
    expect(tourReducer(s, tick(IDLE + 50 + IDLE - 1, IDLE + 50))).toBe(s);
    s = tourReducer(s, tick(IDLE + 50 + IDLE, IDLE + 50));
    expect(s).toMatchObject({ sid: "s2", running: true });
  });
  it("기록 줄 누름 = 고정(순회 끝) · 고정 중 누름 = 목록 펼침/접기 · 고정 중에는 시작하지 않는다", () => {
    let s = run(tourInit(), tick(IDLE), { type: "record" });
    expect(s).toMatchObject({ pinned: "s3", sid: null, running: false, listOpen: false });
    s = tourReducer(s, { type: "record" });
    expect(s.listOpen).toBe(true);
    s = tourReducer(s, { type: "record" });
    expect(s.listOpen).toBe(false);
    expect(tourReducer(s, tick(10 * IDLE))).toBe(s);
  });
  it("줄이 없을 때 기록 누름은 아무것도 안 한다", () => {
    const s = tourInit();
    expect(tourReducer(s, { type: "record" })).toBe(s);
  });
  it("목록에서 고르기(pin) · 해제(pin null) · 딥링크 고정 진입", () => {
    let s = run(tourInit(), { type: "toggleList" }, { type: "pin", sid: "s1" });
    expect(s).toMatchObject({ pinned: "s1", listOpen: false });
    s = tourReducer(s, { type: "pin", sid: null });
    expect(s.pinned).toBeNull();
    expect(tourInit("s2").pinned).toBe("s2");
  });
  it("빈 곳 누름 = 고정·목록 해제(한 번에 한 가지) · 그다음은 멈춘 줄 거두기 · 아무것도 없으면 그대로", () => {
    let s = run(tourInit(), { type: "pin", sid: "s1" }, { type: "toggleList" });
    s = tourReducer(s, { type: "empty" });
    expect(s).toMatchObject({ pinned: null, listOpen: false });
    s = run(s, tick(IDLE), tick(IDLE + 10, IDLE + 5)); // 시작 → 멈춤(줄 남음)
    expect(s.sid).toBe("s3");
    s = tourReducer(s, { type: "empty" });
    expect(s.sid).toBeNull();
    expect(tourReducer(s, { type: "empty" })).toBe(s);
  });
  it("선택·검색·리플레이·시트 중(blocked)에는 시작하지 않고, 도는 줄이 있으면 거둔다", () => {
    const s0 = tourInit();
    expect(tourReducer(s0, tick(10 * IDLE, 0, true))).toBe(s0);
    const s1 = tourReducer(s0, tick(IDLE));
    expect(tourReducer(s1, tick(IDLE + 1, 0, true))).toMatchObject({ sid: null, running: false });
  });
  it("순서가 비면 시작하지 않는다", () => {
    const s0 = tourInit();
    expect(tourReducer(s0, tick(10 * IDLE, 0, false, []))).toBe(s0);
  });
  it("초기 성도 차례는 DWELL의 절반만 머물고 다음으로 — 다른 기록은 DWELL 그대로", () => {
    const o = ["s1", "s0"];
    const seeds = new Set(["s0"]);
    const t = (now: number): TourEvent => ({ ...(tick(now, 0, false, o) as Extract<TourEvent, { type: "tick" }>), seeds });
    let s = run(tourInit(), t(IDLE), t(IDLE + DWELL));
    expect(s).toMatchObject({ sid: "s0", at: IDLE + DWELL });
    expect(tourReducer(s, t(IDLE + DWELL + DWELL * SEED_DWELL_MUL - 1))).toBe(s);
    s = tourReducer(s, t(IDLE + DWELL + DWELL * SEED_DWELL_MUL));
    expect(s.sid).toBe("s1");
    expect(tourReducer(s, t(IDLE + DWELL + DWELL * SEED_DWELL_MUL + DWELL / 2))).toBe(s); // 질문은 절반에 넘어가지 않는다
  });
});

describe("tourLook — 초기 성도는 별자리를 그리지 않는다", () => {
  it("seed → 별 안 그림 · 머묾 ×0.5 / 그 밖 종류 → 그림 · ×1", () => {
    expect(SEED_DWELL_MUL).toBe(0.5);
    expect(tourLook("seed")).toEqual({ drawStars: false, dwellMul: 0.5 });
    expect(tourLook("chat")).toEqual({ drawStars: true, dwellMul: 1 });
    expect(tourLook("recommend")).toEqual({ drawStars: true, dwellMul: 1 });
  });
});

describe("tourTimes — 움직임 줄이기", () => {
  it("평소: 유휴 IDLE · 머묾 DWELL · 별자리 그리기 LONG · 줄 교체 SHORT", () => {
    expect(tourTimes(motionOf(false), false)).toEqual({ idle: 8000, dwell: 6000, draw: 1200, swap: 300 });
  });
  it("줄이기: 판정 시간은 그대로, 그리기 0(즉시) · 교체는 MICRO 페이드만", () => {
    expect(tourTimes(motionOf(true), true)).toEqual({ idle: 8000, dwell: 6000, draw: 0, swap: 150 });
  });
});
