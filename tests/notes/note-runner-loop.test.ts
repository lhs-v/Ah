/**
 * T9 — 데몬 루프의 "다음에 무엇을 할까"(스펙 §7.4·§7.5·§8.3). 실제 LISTEN·타이머·DB는 여기 없다:
 * 상주 프로세스는 테스트가 들어갈 수 없는 자리라(claude-args.ts·run-budget.ts와 같은 관례) 판단만
 * 순수 함수로 뽑아 표로 못박는다. 배선(잠금·LISTEN·타이머)은 코디네이터 실측.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NOTE_RUNNER_SAFETY_POLL_MS } from "@/db/schema";
import {
  planNextWork, mergeSignal, parseNotifyPayload, startSafetyPoll, lockHealth,
  type LoopState, type LoopAction, type LoopSignal,
} from "@/notes/note-runner-loop";

/** 기본 상태 = 깨어 있고·백로그 없고·신호 없고·창 밖(= 아무것도 안 할 상태). */
const S = (p: Partial<LoopState> = {}): LoopState =>
  ({ paused: false, backlog: 0, signal: null, inWindow: false, ...p });

describe("planNextWork — 상태 표(스펙 §7.4·§7.5)", () => {
  const table: Array<[string, LoopState, LoopAction["kind"]]> = [
    // 1) 일시정지가 모든 것을 이긴다(§8.3 — 다른 논문을 시도하지 않는다. 자동 재개 없음).
    ["paused: 백로그가 있어도 대기", S({ paused: true, backlog: 5 }), "wait"],
    ["paused: paper_ready가 와도 대기(백로그에 남을 뿐)", S({ paused: true, signal: "paper_ready", backlog: 3 }), "wait"],
    ["paused: 창 안 tick이어도 대기", S({ paused: true, signal: "tick", inWindow: true }), "wait"],
    // 2) run_now = 창 무시 + 배치 1회(지금 의미와 동일 — /status [지금 실행]).
    ["run_now: 창 밖이어도 전량(노트+배치)", S({ signal: "run_now" }), "drain_all"],
    ["run_now: 창 안이어도 전량", S({ signal: "run_now", inWindow: true }), "drain_all"],
    ["run_now: 백로그가 있어도 drain_notes가 아니라 전량", S({ signal: "run_now", backlog: 9 }), "drain_all"],
    // 3) 즉시 처리 — note→suggest는 시간 창을 보지 않는다(D9).
    ["paper_ready: 창 밖이어도 노트 처리", S({ signal: "paper_ready" }), "drain_notes"],
    ["resume: 백로그부터 이어간다(§8.4)", S({ signal: "resume" }), "drain_notes"],
    ["백로그>0: 신호가 없어도(30초 안전망) 노트 처리", S({ backlog: 1 }), "drain_notes"],
    ["백로그>0: 창 안 tick보다 노트가 먼저", S({ backlog: 1, signal: "tick", inWindow: true }), "drain_notes"],
    // 4) 배치(enrich·verify)는 창 안 tick에서만.
    ["tick ∧ 창 안: 배치", S({ signal: "tick", inWindow: true }), "drain_batch"],
    ["tick ∧ 창 밖: 대기", S({ signal: "tick", inWindow: false }), "wait"],
    // 5) 그 밖은 대기.
    ["신호 없음·백로그 0: 대기", S(), "wait"],
    ["신호 없음·창 안: 대기(창만으로는 안 돈다 — 틱이 있어야 한다)", S({ inWindow: true }), "wait"],
  ];
  for (const [name, state, expected] of table) {
    it(name, () => { expect(planNextWork(state).kind).toBe(expected); });
  }

  it("입력을 바꾸지 않는다(순수)", () => {
    const state = S({ backlog: 2, signal: "paper_ready" });
    const snapshot = JSON.stringify(state);
    planNextWork(state);
    expect(JSON.stringify(state)).toBe(snapshot);
  });
});

describe("mergeSignal — 처리 중에 겹쳐 온 신호는 센 쪽이 남는다", () => {
  it("첫 신호는 그대로", () => { expect(mergeSignal(null, "tick")).toBe("tick"); });
  it("run_now > resume > paper_ready > tick", () => {
    expect(mergeSignal("tick", "paper_ready")).toBe("paper_ready");
    expect(mergeSignal("paper_ready", "resume")).toBe("resume");
    expect(mergeSignal("resume", "run_now")).toBe("run_now");
  });
  it("약한 신호는 센 신호를 밀어내지 못한다", () => {
    expect(mergeSignal("run_now", "tick")).toBe("run_now");
    expect(mergeSignal("resume", "paper_ready")).toBe("resume");
  });
  it("같은 신호는 그대로(중복 깨우기가 등급을 낮추지 않는다)", () => {
    const s: LoopSignal = "paper_ready";
    expect(mergeSignal(s, s)).toBe("paper_ready");
  });
});

describe("parseNotifyPayload — 채널 note_runner 페이로드(§7.4)", () => {
  it("run_now·resume은 그대로", () => {
    expect(parseNotifyPayload("run_now")).toBe("run_now");
    expect(parseNotifyPayload("resume")).toBe("resume");
  });
  it("paper_ready:<id>는 paper_ready", () => {
    expect(parseNotifyPayload("paper_ready:0f3b1f6a-0000-4000-8000-000000000000")).toBe("paper_ready");
  });
  it("id 없는 paper_ready:는 모른다(오타를 신호로 삼지 않는다)", () => {
    expect(parseNotifyPayload("paper_ready:")).toBeNull();
    expect(parseNotifyPayload("paper_ready")).toBeNull();
  });
  it("모르는 페이로드는 null — 호출부가 로그만 남기고 무시한다", () => {
    expect(parseNotifyPayload("")).toBeNull();
    expect(parseNotifyPayload("tick")).toBeNull();      // tick은 내부 타이머의 것이지 채널 어휘가 아니다
    expect(parseNotifyPayload("RUN_NOW")).toBeNull();
  });
});

/**
 * 안전망 폴링(스펙 §7.4·§11). LISTEN이 유실되거나 연결이 조용히 끊겨도 백로그가 30초 안에 다시
 * 판정되어야 한다 — 이 그물이 없으면 데몬은 살아 있는데 큐만 쌓이는, 가장 알아채기 어려운 고장이 된다.
 * 진짜 30초를 기다릴 수 없으니 타이머를 목으로 돌린다(vi.useFakeTimers).
 */
describe("startSafetyPoll — NOTIFY 유실을 덮는 30초 그물", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("주기는 NOTE_RUNNER_SAFETY_POLL_MS 한 원천이다(러너에 리터럴 30_000을 적지 않는다)", () => {
    expect(NOTE_RUNNER_SAFETY_POLL_MS).toBe(30_000);
  });

  it("신호가 하나도 안 와도 주기마다 한 번씩 깨운다", () => {
    const fn = vi.fn();
    const poll = startSafetyPoll(fn, NOTE_RUNNER_SAFETY_POLL_MS);
    // 시작하자마자 부르지 않는다 — 기동 직후 백로그 훑기는 호출부가 이미 한 번 했다(§7.3 4단계).
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(NOTE_RUNNER_SAFETY_POLL_MS - 1);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(NOTE_RUNNER_SAFETY_POLL_MS * 3);
    expect(fn).toHaveBeenCalledTimes(4);
    poll.stop();
  });

  it("stop 뒤에는 더 깨우지 않는다(종료 경로에서 타이머가 프로세스를 붙잡지 않게)", () => {
    const fn = vi.fn();
    const poll = startSafetyPoll(fn, NOTE_RUNNER_SAFETY_POLL_MS);
    vi.advanceTimersByTime(NOTE_RUNNER_SAFETY_POLL_MS);
    poll.stop();
    vi.advanceTimersByTime(NOTE_RUNNER_SAFETY_POLL_MS * 5);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("콜백이 던져도 다음 주기가 죽지 않는다(DB 일시 장애가 그물을 걷어 가면 안 된다)", () => {
    const errors: unknown[] = [];
    const fn = vi.fn(() => { throw new Error("db down"); });
    const poll = startSafetyPoll(fn, NOTE_RUNNER_SAFETY_POLL_MS, (e) => errors.push(e));
    vi.advanceTimersByTime(NOTE_RUNNER_SAFETY_POLL_MS * 3);
    expect(fn).toHaveBeenCalledTimes(3);
    expect(errors).toHaveLength(3);
    poll.stop();
  });
});

/**
 * T9 리뷰 R1 ③ — advisory lock은 **세션**에 붙는다: 잠금 커넥션이 조용히 끊겼다 다시 붙으면
 * 프로세스는 살아 있는데 잠금만 사라진다(그때 둘째 러너가 들어와 같은 논문을 동시에 돈다).
 * 안전망 틱마다 "내 백엔드가 그 잠금을 아직 쥐고 있나"를 묻고, 그 답 → 행동의 판정만 여기서 못박는다.
 */
describe("lockHealth — 잠금이 아직 내 것인가(§7.2)", () => {
  it("행이 있으면 그대로 쥐고 있다", () => {
    expect(lockHealth(1, false)).toBe("held");
    // 재획득 시도조차 하지 않았어야 정상이지만, 값이 와도 행 유무가 이긴다(사실이 먼저다).
    expect(lockHealth(1, true)).toBe("held");
  });
  it("행이 없는데 다시 잡혔으면 재획득(연결이 끊겼다 붙은 것 — 계속 진행)", () => {
    expect(lockHealth(0, true)).toBe("reacquired");
  });
  it("행이 없고 다시 못 잡으면 상실 — 다른 러너가 그 잠금을 쥐었다는 뜻이다", () => {
    expect(lockHealth(0, false)).toBe("lost");
  });
});
