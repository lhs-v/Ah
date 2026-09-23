/**
 * 데몬 골격 조각 둘(스펙 §3 "유지" — 30초 안전망·잠금 건강 확인). note-runner-loop.ts에서 이사했다
 * (그 파일의 판정 본체는 잡 스케줄러로 대체돼 T9가 지운다). 배선(잠금·LISTEN·타이머)은 코디네이터 실측이고
 * 여기는 판정·타이머 손잡이만 가짜 타이머로 못박는다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NOTE_RUNNER_SAFETY_POLL_MS } from "@/db/schema";
import { startSafetyPoll, lockHealth } from "@/jobs/daemon-guards";

describe("startSafetyPoll — NOTIFY 유실을 덮는 30초 그물", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("주기는 NOTE_RUNNER_SAFETY_POLL_MS 한 원천이다(러너에 리터럴 30_000을 적지 않는다)", () => {
    expect(NOTE_RUNNER_SAFETY_POLL_MS).toBe(30_000);
  });

  it("신호가 하나도 안 와도 주기마다 한 번씩 깨운다", () => {
    const fn = vi.fn();
    const poll = startSafetyPoll(fn, NOTE_RUNNER_SAFETY_POLL_MS);
    // 시작하자마자 부르지 않는다 — 기동 직후 첫 판정은 호출부가 이미 한 번 했다.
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

describe("lockHealth — 잠금이 아직 내 것인가", () => {
  it("행이 있으면 그대로 쥐고 있다(재획득 값이 와도 행 유무가 이긴다 — 사실이 먼저다)", () => {
    expect(lockHealth(1, false)).toBe("held");
    expect(lockHealth(1, true)).toBe("held");
  });
  it("행이 없는데 다시 잡혔으면 재획득(연결이 끊겼다 붙은 것 — 계속 진행)", () => {
    expect(lockHealth(0, true)).toBe("reacquired");
  });
  it("행이 없고 다시 못 잡으면 상실 — 다른 러너가 그 잠금을 쥐었다는 뜻이다", () => {
    expect(lockHealth(0, false)).toBe("lost");
  });
});
