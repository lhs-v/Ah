/**
 * 데몬 heartbeat(틱과 작업 구분 — 브리프 B1) — 표 daemon_heartbeat 한 행의 읽기·쓰기(PGlite)와 순수 판정 둘:
 * tickStale(살아는 있는데 응답이 늦다)의 경계 · createTickBeat(쓰기 실패를 삼키고 첫 실패·복구만 로그).
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { NOTE_RUNNER_SAFETY_POLL_MS } from "@/db/schema";
import {
  loadHeartbeat, markDaemonStart, markDaemonTick, tickStale, createTickBeat, TICK_STALE_MS,
  markDaemonStop, daemonStopLine, STOP_REASON_MAX,
} from "@/jobs/heartbeat";
import { STOP_REASON_MISSING, stopReasonText } from "@/jobs/status-vocab";

const T0 = new Date("2026-10-02T03:00:00Z");
const sec = (n: number) => new Date(T0.getTime() + n * 1000);

describe("heartbeat 표 — 한 행(id 'default')", () => {
  it("행이 없으면 null(마이그레이션 직후·데몬 미기동)", async () => {
    const db = await createTestDb();
    expect(await loadHeartbeat(db)).toBeNull();
  });

  it("기동 = started_at = tick_at = now · 재기동은 둘 다 새로(upsert — 행은 하나)", async () => {
    const db = await createTestDb();
    await markDaemonStart(db, T0);
    expect(await loadHeartbeat(db)).toEqual({ startedAt: T0, tickAt: T0, stoppedAt: null, stopReason: null });
    await markDaemonTick(db, sec(30));
    await markDaemonStart(db, sec(90));
    expect(await loadHeartbeat(db)).toMatchObject({ startedAt: sec(90), tickAt: sec(90) });
  });

  // 2026-10-25 후속 5 — 10-25 16:29 데몬이 0xC0000409로 죽었는데 로그·화면 어디에도 사유가 없었다.
  it("정지 기록(0073) — markDaemonStop이 시각·사유를 남기고(300자 상한) 재기동이 비운다 · 기록 없는 정지 = 급정지", async () => {
    const db = await createTestDb();
    await markDaemonStop(db, sec(5), "SIGTERM"); // 행이 없으면 아무것도 안 만든다(말할 맥박이 없다)
    expect(await loadHeartbeat(db)).toBeNull();
    await markDaemonStart(db, T0);
    await markDaemonStop(db, sec(60), `잡히지 않은 예외 — ${"x".repeat(400)}`);
    const stopped = await loadHeartbeat(db);
    expect(stopped).toMatchObject({ startedAt: T0, tickAt: T0, stoppedAt: sec(60) });
    expect(stopped!.stopReason).toHaveLength(STOP_REASON_MAX);
    await markDaemonStart(db, sec(120));
    expect(await loadHeartbeat(db)).toEqual({ startedAt: sec(120), tickAt: sec(120), stoppedAt: null, stopReason: null });
    // 판정 낱말 한 벌 — 사유가 없으면 급정지(띠·홈 경보·내비 점이 같은 말)
    expect(stopReasonText(null)).toBe(STOP_REASON_MISSING);
    expect(stopReasonText("SIGTERM")).toBe("SIGTERM");
  });

  it("daemonStopLine — 동기 로그 한 줄(코드·사유, 줄바꿈은 한 줄로)", () => {
    expect(daemonStopLine(T0, 1, "잡히지 않은 예외 — Error: boom\n    at x")).toBe(
      "[note-run 2026-10-02T03:00:00.000Z] 데몬 종료 — 코드 1 · 사유 잡히지 않은 예외 — Error: boom | at x\n",
    );
    expect(daemonStopLine(T0, null, "SIGTERM")).toContain("코드 ? · 사유 SIGTERM");
  });

  it("틱 = tick_at만 전진 — 기동 시각은 그대로", async () => {
    const db = await createTestDb();
    await markDaemonStart(db, T0);
    await markDaemonTick(db, sec(30));
    await markDaemonTick(db, sec(60));
    expect(await loadHeartbeat(db)).toMatchObject({ startedAt: T0, tickAt: sec(60) });
  });

  it("행 없이 틱이 오면(기동 쓰기가 실패했던 데몬) 그 틱을 기동 시각으로 삼아 행을 만든다", async () => {
    const db = await createTestDb();
    await markDaemonTick(db, sec(30));
    expect(await loadHeartbeat(db)).toMatchObject({ startedAt: sec(30), tickAt: sec(30) });
  });

  it("늦게 도착한 옛 틱은 tick_at을 뒤로 돌리지 않는다(쓰기가 역순으로 끝나도 맥박은 전진만)", async () => {
    const db = await createTestDb();
    await markDaemonStart(db, T0);
    await markDaemonTick(db, sec(60));
    await markDaemonTick(db, sec(30));
    expect(await loadHeartbeat(db)).toMatchObject({ startedAt: T0, tickAt: sec(60) });
  });
});

describe("tickStale — 잠금은 쥐었는데 틱이 안전망 주기의 3배를 넘게 멎었나", () => {
  it("문턱은 안전망 주기에서 유도한다(리터럴 아님)", () => {
    expect(TICK_STALE_MS).toBe(NOTE_RUNNER_SAFETY_POLL_MS * 3);
  });

  it("경계 — 정확히 3배는 아직 아니다, 그 직후부터 지연", () => {
    expect(tickStale(true, T0, new Date(T0.getTime() + TICK_STALE_MS))).toBe(false);
    expect(tickStale(true, T0, new Date(T0.getTime() + TICK_STALE_MS + 1))).toBe(true);
  });

  it("잠금이 없으면(데몬 정지) 지연이 아니다 — 정지는 따로 말한다 · 틱 기록이 없어도 지연이 아니다", () => {
    expect(tickStale(false, T0, new Date(T0.getTime() + TICK_STALE_MS * 10))).toBe(false);
    expect(tickStale(true, null, T0)).toBe(false);
  });
});

describe("createTickBeat — 쓰기 실패가 데몬을 죽이지 않고, 로그는 첫 실패와 복구만", () => {
  const noop = async () => {};

  it("실패를 삼킨다 · 연속 실패는 한 줄 · 복구 한 줄 · 다시 실패하면 다시 한 줄", async () => {
    const logs: string[] = [];
    let fail = true;
    let calls = 0;
    const { beat } = createTickBeat({ start: noop, tick: async () => { calls++; if (fail) throw new Error("db down"); } }, (m) => logs.push(m));
    await beat();
    await beat();
    await beat();
    expect(calls).toBe(3);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("db down");
    fail = false;
    await beat();
    await beat();
    expect(logs).toHaveLength(2);
    fail = true;
    await beat();
    expect(logs).toHaveLength(3);
  });

  it("성공만 이어지면 아무것도 적지 않는다", async () => {
    const logs: string[] = [];
    const hb = createTickBeat({ start: noop, tick: noop }, (m) => logs.push(m));
    await hb.start();
    await hb.beat();
    await hb.beat();
    expect(logs).toEqual([]);
  });

  it("앞 쓰기가 안 끝났으면 이번 틱은 건너뛴다(재진입 없음 — 느린 DB에서 쓰기가 쌓이지 않게)", async () => {
    let release!: () => void;
    let calls = 0;
    const hb = createTickBeat({ start: noop, tick: () => { calls++; return new Promise<void>((r) => { release = r; }); } }, () => {});
    const first = hb.beat();
    await hb.beat(); // 첫 쓰기가 매달린 동안 — 건너뛴다(곧바로 돌아온다)
    expect(calls).toBe(1);
    release();
    await first;
    const third = hb.beat(); // 끝난 뒤에는 다시 쓴다
    expect(calls).toBe(2);
    release();
    await third;
  });

  it("기동 쓰기가 실패하면 던지지 않고, 성공할 때까지 틱 대신 기동 쓰기를 한다(옛 데몬의 started_at이 남지 않게)", async () => {
    const logs: string[] = [];
    const order: string[] = [];
    let startFails = 2;
    const hb = createTickBeat({
      start: async () => { order.push("start"); if (startFails-- > 0) throw new Error("db down"); },
      tick: async () => { order.push("tick"); },
    }, (m) => logs.push(m));
    await hb.start(); // 실패 1 — 삼킨다
    await hb.beat();  // 실패 2 — 여전히 기동 쓰기를 빚진다
    await hb.beat();  // 성공 — 기동 쓰기로 갚았다
    await hb.beat();  // 이제부터 틱
    expect(order).toEqual(["start", "start", "start", "tick"]);
    expect(logs).toHaveLength(2); // 첫 실패 · 복구
    expect(logs[0]).toContain("db down");
  });

  it("PGlite 끝에서 끝: 옛 데몬 행이 남은 채 기동 쓰기가 실패해도 첫 성공 틱이 started_at을 새로 쓴다", async () => {
    const db = await createTestDb();
    await markDaemonStart(db, T0); // 옛 데몬
    let at = sec(600);
    let down = true;
    const hb = createTickBeat({
      start: async () => { if (down) throw new Error("db down"); await markDaemonStart(db, at); },
      tick: () => markDaemonTick(db, at),
    }, () => {});
    await hb.start();
    down = false;
    at = sec(630);
    await hb.beat();
    expect(await loadHeartbeat(db)).toMatchObject({ startedAt: sec(630), tickAt: sec(630) });
    at = sec(660);
    await hb.beat();
    expect(await loadHeartbeat(db)).toMatchObject({ startedAt: sec(630), tickAt: sec(660) });
  });
});
