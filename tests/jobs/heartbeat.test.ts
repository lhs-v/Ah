/**
 * 데몬 heartbeat(틱과 작업 구분 — 브리프 B1) — 표 daemon_heartbeat 한 행의 읽기·쓰기(PGlite)와 순수 판정 둘:
 * tickStale(살아는 있는데 응답이 늦다)의 경계 · createTickBeat(쓰기 실패를 삼키고 첫 실패·복구만 로그).
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { NOTE_RUNNER_SAFETY_POLL_MS } from "@/db/schema";
import {
  loadHeartbeat, markDaemonStart, markDaemonTick, tickStale, createTickBeat, TICK_STALE_MS,
} from "@/jobs/heartbeat";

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
    expect(await loadHeartbeat(db)).toEqual({ startedAt: T0, tickAt: T0 });
    await markDaemonTick(db, sec(30));
    await markDaemonStart(db, sec(90));
    expect(await loadHeartbeat(db)).toEqual({ startedAt: sec(90), tickAt: sec(90) });
  });

  it("틱 = tick_at만 전진 — 기동 시각은 그대로", async () => {
    const db = await createTestDb();
    await markDaemonStart(db, T0);
    await markDaemonTick(db, sec(30));
    await markDaemonTick(db, sec(60));
    expect(await loadHeartbeat(db)).toEqual({ startedAt: T0, tickAt: sec(60) });
  });

  it("행 없이 틱이 오면(기동 쓰기가 실패했던 데몬) 그 틱을 기동 시각으로 삼아 행을 만든다", async () => {
    const db = await createTestDb();
    await markDaemonTick(db, sec(30));
    expect(await loadHeartbeat(db)).toEqual({ startedAt: sec(30), tickAt: sec(30) });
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
  it("실패를 삼킨다 · 연속 실패는 한 줄 · 복구 한 줄 · 다시 실패하면 다시 한 줄", async () => {
    const logs: string[] = [];
    let fail = true;
    let calls = 0;
    const beat = createTickBeat(async () => { calls++; if (fail) throw new Error("db down"); }, (m) => logs.push(m));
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
    const beat = createTickBeat(async () => {}, (m) => logs.push(m));
    await beat();
    await beat();
    expect(logs).toEqual([]);
  });
});
