/**
 * 데몬 골격 조각 둘(스펙 §3 "유지" — 30초 안전망·잠금 건강 확인). note-runner-loop.ts에서 이사했다
 * (그 파일의 판정 본체는 잡 스케줄러로 대체돼 T9가 지운다). 배선(잠금·LISTEN·타이머)은 코디네이터 실측이고
 * 여기는 판정·타이머 손잡이만 가짜 타이머로 못박는다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NOTE_RUNNER_SAFETY_POLL_MS } from "@/db/schema";
import { startSafetyPoll, lockHealth, makeSafetyTick } from "@/jobs/daemon-guards";
import { createTickBeat } from "@/jobs/heartbeat";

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

describe("makeSafetyTick — 안전망 한 번 = 잠금 점검 → 틱 기록 → 판정(브리프 B1)", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("주기마다 틱을 쓰고, 그 순서는 잠금 점검 뒤·판정 앞이다", async () => {
    const order: string[] = [];
    const tick = makeSafetyTick({
      checkLock: async () => { order.push("lock"); },
      beat: createTickBeat({ start: async () => {}, tick: async () => { order.push("beat"); } }, () => {}).beat,
      pump: async () => { order.push("pump"); },
    });
    const poll = startSafetyPoll(() => { void tick(); }, NOTE_RUNNER_SAFETY_POLL_MS);
    await vi.advanceTimersByTimeAsync(NOTE_RUNNER_SAFETY_POLL_MS * 2);
    expect(order).toEqual(["lock", "beat", "pump", "lock", "beat", "pump"]);
    poll.stop();
  });

  it("틱 쓰기가 계속 실패해도 판정은 매 주기 돌고, 로그는 첫 실패 한 줄뿐이다", async () => {
    const logs: string[] = [];
    const pump = vi.fn(async () => {});
    const tick = makeSafetyTick({
      checkLock: async () => {},
      beat: createTickBeat({ start: async () => {}, tick: async () => { throw new Error("db down"); } }, (m) => logs.push(m)).beat,
      pump,
    });
    const poll = startSafetyPoll(() => { void tick(); }, NOTE_RUNNER_SAFETY_POLL_MS);
    await vi.advanceTimersByTimeAsync(NOTE_RUNNER_SAFETY_POLL_MS * 4);
    expect(pump).toHaveBeenCalledTimes(4);
    expect(logs).toHaveLength(1);
    poll.stop();
  });

  it("판정(pump)이 오래 걸려도 다음 주기의 틱은 찍힌다 — 맥박은 pump 안이 아니라 타이머 경로다", async () => {
    let beats = 0;
    let busy = false;
    const tick = makeSafetyTick({
      checkLock: async () => {},
      beat: createTickBeat({ start: async () => {}, tick: async () => { beats++; } }, () => {}).beat,
      // 데몬 pump처럼: 이미 도는 중이면 곧바로 돌아가고, 첫 판은 긴 LLM 호출로 묶여 있다
      pump: async () => { if (busy) return; busy = true; await new Promise(() => {}); },
    });
    const poll = startSafetyPoll(() => { void tick(); }, NOTE_RUNNER_SAFETY_POLL_MS);
    await vi.advanceTimersByTimeAsync(NOTE_RUNNER_SAFETY_POLL_MS * 3);
    expect(beats).toBe(3);
    poll.stop();
  });
});

describe("scripts/note-run.ts 배선 순서(소스 구조 — import하면 데몬이 도는 파일이라 실행으로는 못 닿는다)", () => {
  const src = fs.readFileSync(path.join(process.cwd(), "scripts/note-run.ts"), "utf8");

  it("안전망(startSafetyPoll)을 기동 만회 pump보다 먼저 건다 — 백로그가 긴 첫 판 동안에도 틱이 찍힌다", () => {
    const poll = src.indexOf("poll = startSafetyPoll("); // 주석 속 낱말이 아니라 호출 자리
    const firstPump = src.indexOf("await pump(");
    expect(poll).toBeGreaterThan(0);
    expect(firstPump).toBeGreaterThan(0);
    expect(src.indexOf("await pump(", firstPump + 1)).toBe(-1); // 기동 만회 pump는 하나뿐
    expect(poll).toBeLessThan(firstPump);
  });

  it("한 걸음의 호출은 종류로 부른다 — callLlm은 createKindCallLlm, callPolicies는 routedCallPolicies이고 둘이 같은 정지(paused)·같은 시각(at)을 본다", () => {
    // 둘이 어긋나면(한쪽만 새 시각) 러너의 canEscalate(kind)와 실제로 가는 칸이 다른 정지를 본다 — 실행으로는 못 닿는 자리라 소스로 못박는다.
    expect(src).toContain("callLlm: createKindCallLlm(kindPolicies, caller, paused, at),");
    expect(src).toContain("callPolicies: routedCallPolicies(kindPolicies, paused, at),");
    expect(src).not.toContain("caller.forPolicy("); // 잡 하나의 정책으로 호출기를 닫는 배선은 없다(종류가 정책을 고른다)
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
