/**
 * 단위 실패 기억(job_unit_failures, 10-05) — 실패 억제가 데몬 재시작 뒤에도 이어지고, 연속 실패가 상한에 닿은 단위는 포기한다.
 * 핀하는 것:
 *   ① 실패 = 메모리 책 + 표 upsert(+1) · 성공 = 행 삭제
 *   ② 재시작(모듈을 새로 읽은 프로세스)의 첫 조회가 표로 메모리 책을 시드한다 — 대기는 기존 곡선(failureWaitMs) 그대로
 *   ③ 연속 UNIT_FAILURE_GIVE_UP회면 억제가 풀려도 선별에서 빠진다 · 수동 회차는 빈 목록 · 성공하면 포기가 풀린다
 *   ④ note 러너 배선 — 한도(blocked)는 세지 않는다 · 재시작 뒤에도 호출 0 · 수동 회차의 성공이 행을 지운다
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createTestDb, type TestDb } from "../../helpers/db";
import { jobUnitFailures, papers, NOTE_RUNNER_FAIL_COOLDOWN_MS } from "@/db/schema";
import { LimitError } from "@/notes/llm-limit";
import {
  UNIT_FAILURE_GIVE_UP, bumpUnitFailure, clearUnitCooldowns, failingUnits, isFailingUnit, noteUnitFailure, noteUnitSuccess, unitCooldown, unitSkipIds,
  takeNotedUnitFailures, undoUnitFailure,
} from "@/jobs/runners/cooldown";
import { noteRunners } from "@/jobs/runners/note";
import { createProviderBreaker, executeJob, runLoopStep, type LoopDeps } from "@/jobs/loop";
import type { SchedulerInput } from "@/jobs/scheduler";
import type { JobCtx, UnitResult } from "@/jobs/runners/types";
import { callPolicies, mkCtx, reply, scriptedLlm } from "./ctx-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); clearUnitCooldowns(); });

const HOUR = NOTE_RUNNER_FAIL_COOLDOWN_MS;
const T0 = new Date("2026-10-05T00:00:00Z");
const after = (ms: number) => new Date(T0.getTime() + ms);
const rows = async () => (await db.select().from(jobUnitFailures)).map((r) => [r.job, r.unitId, r.failures]);

/** 재시작 = 모듈 상태(메모리 책·시드 표지)가 0인 새 프로세스. */
async function restarted() {
  vi.resetModules();
  return import("@/jobs/runners/cooldown");
}

describe("단위 실패 기억 — 표와 메모리 책", () => {
  it("상수: 포기 상한 5", () => { expect(UNIT_FAILURE_GIVE_UP).toBe(5); });

  it("실패는 행을 만들고 거듭되면 +1 · 마지막 사유를 적는다 · 성공은 행을 지운다 · 잡마다 따로", async () => {
    await noteUnitFailure(db, "note", "p1", "Error: 첫 실패", T0);
    await noteUnitFailure(db, "note", "p1", "Error: 둘째 실패", after(HOUR));
    await noteUnitFailure(db, "enrich", "method:m1", "Error: x", T0);
    expect((await rows()).sort()).toEqual([["enrich", "method:m1", 1], ["note", "p1", 2]]);
    const [p1] = (await db.select().from(jobUnitFailures)).filter((r) => r.unitId === "p1");
    expect([p1.lastError, p1.lastFailedAt]).toEqual(["Error: 둘째 실패", after(HOUR)]);

    await noteUnitSuccess(db, "note", "p1");
    expect(await rows()).toEqual([["enrich", "method:m1", 1]]);
  });

  it("재시작한 프로세스의 첫 조회가 표로 책을 시드한다 — 2회 실패면 마지막 실패에서 2시간(기존 곡선)", async () => {
    await noteUnitFailure(db, "note", "p1", "Error: a", T0);
    await noteUnitFailure(db, "note", "p1", "Error: b", after(HOUR));
    const fresh = await restarted();
    expect(fresh.unitCooldown("note").size()).toBe(0); // 새 프로세스 — 기억이 없다
    expect(await fresh.unitSkipIds(db, "note", after(HOUR + 2 * HOUR - 1))).toEqual(["p1"]);
    expect(await fresh.unitSkipIds(db, "note", after(HOUR + 2 * HOUR))).toEqual([]); // 경계에서 풀린다
    expect(await fresh.unitSkipIds(db, "suggest", after(HOUR))).toEqual([]);           // 다른 잡은 무관
  });

  it("비우기([지금 실행]·[재개]) 뒤에는 다시 시드하지 않는다 — 사람이 '지금 다시'라고 했다", async () => {
    await noteUnitFailure(db, "note", "p1", "Error: a", T0);
    expect(await unitSkipIds(db, "note", after(1))).toEqual(["p1"]);
    clearUnitCooldowns("note");
    expect(await unitSkipIds(db, "note", after(2))).toEqual([]);
    expect(await rows()).toEqual([["note", "p1", 1]]); // 연속 실패 수는 사실이라 그대로다
  });

  it("연속 5회 실패한 단위는 억제가 풀린 뒤에도 빠진다(포기) · 수동 회차는 빈 목록 · 성공하면 풀린다", async () => {
    const logs: string[] = [];
    for (let i = 0; i < UNIT_FAILURE_GIVE_UP; i++) {
      await noteUnitFailure(db, "note", "p1", "Error: 결정적 고장", after(i * 48 * HOUR), (m) => logs.push(m));
    }
    expect(logs).toEqual([`포기 note p1 — 연속 실패 5회, 더 시도하지 않는다([지금 실행]은 한 번 더 시도한다)`]);
    const muchLater = after(1000 * HOUR); // 억제(상한 24시간)는 오래전에 풀렸다
    expect(unitCooldown("note").activeIds(muchLater)).toEqual([]);
    expect(await unitSkipIds(db, "note", muchLater)).toEqual(["p1"]);
    expect(await unitSkipIds(db, "note", muchLater, { manual: true })).toEqual([]);
    // 재시작해도 포기는 남는다.
    expect(await (await restarted()).unitSkipIds(db, "note", muchLater)).toEqual(["p1"]);

    await noteUnitSuccess(db, "note", "p1");
    expect(await unitSkipIds(db, "note", muchLater)).toEqual([]);
  });

  it("4회까지는 포기가 아니다 — 억제가 풀리면 다시 선별된다", async () => {
    for (let i = 0; i < UNIT_FAILURE_GIVE_UP - 1; i++) await noteUnitFailure(db, "note", "p1", "Error: x", after(i * 48 * HOUR));
    expect(await unitSkipIds(db, "note", after(1000 * HOUR))).toEqual([]);
  });

  it("표를 못 읽고 못 써도 던지지 않는다 — 메모리 책만으로 돈다", async () => {
    const broken = {
      select: () => { throw new Error("relation \"job_unit_failures\" does not exist"); },
      insert: () => { throw new Error("relation \"job_unit_failures\" does not exist"); },
      delete: () => { throw new Error("relation \"job_unit_failures\" does not exist"); },
    } as unknown as TestDb;
    const logs: string[] = [];
    await noteUnitFailure(broken, "note", "p1", "Error: x", T0, (m) => logs.push(m));
    expect(await unitSkipIds(broken, "note", after(1), { log: (m) => logs.push(m) })).toEqual(["p1"]);
    await noteUnitSuccess(broken, "note", "p1", (m) => logs.push(m));
    expect(logs).toHaveLength(3);
  });
});

describe("note 러너 배선", () => {
  const RAW_NOTE = JSON.stringify({
    summary: { md: "scaling law를 실증한 논문.", anchors: [{ quote: "scaling laws" }] },
    sections: { background: { md: "**scaling law** 연구.", anchors: [{ quote: "scaling laws" }], status: "ok" } },
    signals: { concepts: ["scaling law"], methods: [], problems: [] },
  });
  const RAW_SUGGEST = JSON.stringify({ taskLinks: [], conceptLinks: [], benchmarkLinks: [] });
  const mkPaper = async (title: string) =>
    (await db.insert(papers).values({ title, status: "ready", mapStatus: "active", fullText: "we study scaling laws." }).returning())[0];

  it("한도로 막힌 단위는 실패로 세지 않는다", async () => {
    await mkPaper("P");
    const llm = scriptedLlm(() => { throw new LimitError("claude", null, "usage limit"); });
    const r = await noteRunners.runOne!(mkCtx(db, "note", { callLlm: llm.fn }));
    expect(r.status).toBe("blocked");
    expect(await rows()).toEqual([]);
  });

  it("실패한 논문은 재시작 뒤에도 다시 시도되지 않는다(호출 0) · 수동 회차가 성공하면 행이 지워진다", async () => {
    const p = await mkPaper("P");
    const bad = scriptedLlm(reply("JSON 아님"));
    expect((await noteRunners.runOne!(mkCtx(db, "note", { callLlm: bad.fn }))).status).toBe("failed");
    expect(await rows()).toEqual([["note", p.id, 1]]);

    // 재시작 — 러너도 새 모듈로 읽는다(메모리 책 0).
    vi.resetModules();
    const fresh = await import("@/jobs/runners/note");
    expect(await fresh.noteRunners.hasWork(mkCtx(db, "note"))).toBe(0);
    expect((await fresh.noteRunners.runOne!(mkCtx(db, "note"))).unitId).toBe(""); // callLlm 기본값은 던지는 목 — 호출 0

    const good = scriptedLlm(reply(RAW_NOTE), reply(RAW_SUGGEST));
    const r = await fresh.noteRunners.runOne!(mkCtx(db, "note", { callLlm: good.fn, manual: true }));
    expect(r).toMatchObject({ status: "ok", unitId: p.id });
    expect(await rows()).toEqual([]);
  });
});

// 2026-10-19 잡 실패 조사 B2 — 공급자 고장(서로 다른 단위 3연속 호출 실패 → 회로 차단)이면 그 구간의 단위 실패 +1을 되돌린다.
// 10-16 고장 동안 enrich 단위(cyclegan)가 연속 5회로 포기된 실사고의 핀. 걸음은 실제 runLoopStep·executeJob·breaker, 표는 PGlite.
describe("공급자 고장 구간의 단위 실패 되돌리기(B2)", () => {
  const NOW = new Date("2026-10-16T00:34:00Z");
  const INPUT = { jobs: [], now: NOW, inWindow: true, paused: { claude: null, codex: null, agy: null }, callPolicies: callPolicies(), dailyRemaining: null, signals: [] } as SchedulerInput;
  const ctx = { policy: { provider: "claude" } } as JobCtx;

  /** enrich 한 걸음 = 그 단위의 실패(표 +1) + 공급자 호출 실패 관찰 — 실전 배선(note-run.ts)과 같은 take 순서. */
  function deps(units: string[], logs: string[]): LoopDeps {
    const breaker = createProviderBreaker();
    return {
      now: () => NOW,
      buildInput: async () => INPUT,
      pick: () => ({ jobId: "enrich", manual: false }),
      roundJob: () => false,
      consumeManual: async () => {},
      openRound: async () => "r",
      recordUnitStart: async () => ({ runId: "u", created: true, prevFinishedAt: null }),
      run: async () => {
        const unitId = units.shift()!;
        takeNotedUnitFailures();
        const def = {
          runOne: async (): Promise<UnitResult> => {
            await noteUnitFailure(db, "enrich", unitId, "Command failed: codex.exe · exit 1", NOW);
            breaker.note({ provider: "claude", ok: false });
            return { status: "failed", unitId, counters: {}, error: "Command failed: codex.exe · exit 1" };
          },
        };
        return executeJob(def, ctx, () => [], breaker.take, takeNotedUnitFailures);
      },
      recordUnitEnd: async () => {},
      closeRound: async () => {},
      afterStep: () => {},
      pause: async () => {},
      breaker,
      undoUnitFailures: async (items) => { for (const u of items) await undoUnitFailure(db, u.job, u.unitId); },
      log: (m) => { logs.push(m); },
    };
  }

  it("3연속 실패로 회로가 걸리면 세 단위의 failures가 걸리기 전 값으로 — 전부터 있던 행은 −1, 그 구간에 생긴 행은 삭제", async () => {
    await noteUnitFailure(db, "enrich", "method:cyclegan", "Error: 이전 실패", new Date("2026-10-15T00:00:00Z"));
    await noteUnitFailure(db, "enrich", "method:cyclegan", "Error: 이전 실패", new Date("2026-10-15T01:00:00Z"));
    takeNotedUnitFailures(); // 위 둘은 걸음 밖(이전 회차)의 기록
    const logs: string[] = [];
    const d = deps(["method:cyclegan", "method:b", "method:c"], logs);
    await runLoopStep(d);
    await runLoopStep(d);
    expect((await rows()).sort()).toEqual([["enrich", "method:b", 1], ["enrich", "method:cyclegan", 3]]); // 걸리기 전엔 +1 그대로
    await runLoopStep(d);
    expect(await rows()).toEqual([["enrich", "method:cyclegan", 2]]);
    expect(logs.some((l) => l.startsWith("단위 실패 되돌림 3건 — 공급자 고장 구간"))).toBe(true);
  });

  it("회로가 안 걸린 실패는 그대로 +1(단위 탓일 수 있다) · 포기 상한에 닿았던 단위도 되돌리면 다시 선별에 든다", async () => {
    const logs: string[] = [];
    const d = deps(["method:a", "method:b"], logs);
    await runLoopStep(d);
    await runLoopStep(d);
    expect((await rows()).sort()).toEqual([["enrich", "method:a", 1], ["enrich", "method:b", 1]]);
    expect(logs.some((l) => l.startsWith("단위 실패 되돌림"))).toBe(false);

    for (let i = 0; i < UNIT_FAILURE_GIVE_UP - 1; i++) await noteUnitFailure(db, "enrich", "method:x", "Error", NOW);
    await noteUnitFailure(db, "enrich", "method:x", "Error", NOW);
    expect(await unitSkipIds(db, "enrich", new Date(NOW.getTime() + 48 * HOUR))).toContain("method:x"); // 포기
    await undoUnitFailure(db, "enrich", "method:x");
    expect(await unitSkipIds(db, "enrich", new Date(NOW.getTime() + 48 * HOUR))).not.toContain("method:x");
  });
});

describe("데몬 밖에서 남기는 실패(2026-11-08 — 웹의 대화 포착이 S2 일시 실패를 s2 회차에 맡긴다)", () => {
  it("bumpUnitFailure는 표만 +1 한다 — 메모리 책·걸음 기록은 그대로(웹 프로세스에는 걸음이 없다) · 올린 뒤 수를 돌려준다", async () => {
    takeNotedUnitFailures();
    expect(await bumpUnitFailure(db, "s2", "capture:Some Ref", "Semantic Scholar 429", T0)).toBe(1);
    expect(await bumpUnitFailure(db, "s2", "capture:Some Ref", "Semantic Scholar 429 again", after(HOUR))).toBe(2);
    expect(await rows()).toEqual([["s2", "capture:Some Ref", 2]]);
    const [row] = await db.select().from(jobUnitFailures);
    expect(row).toMatchObject({ lastError: "Semantic Scholar 429 again", lastFailedAt: after(HOUR) });
    expect(unitCooldown("s2").activeIds(after(HOUR))).toEqual([]);
    expect(takeNotedUnitFailures()).toEqual([]);
  });

  it("데몬이 처음 조회할 때 표로 억제를 시드한다 — 웹이 남긴 실패도 같은 대기 곡선(1시간)을 탄다", async () => {
    await bumpUnitFailure(db, "s2", "capture:Some Ref", "e", T0);
    expect(await unitSkipIds(db, "s2", after(HOUR / 2))).toEqual(["capture:Some Ref"]);
    expect(await unitSkipIds(db, "s2", after(2 * HOUR))).toEqual([]);
  });

  it("failingUnits는 잡·접두로 고른다(오래 기다린 순) · isFailingUnit은 열쇠가 정확히 같아야 참", async () => {
    await bumpUnitFailure(db, "s2", "capture:b", "e", after(HOUR));
    await bumpUnitFailure(db, "s2", "capture:a", "e", T0);
    await bumpUnitFailure(db, "s2", "other:c", "e", T0);
    await bumpUnitFailure(db, "note", "capture:a", "e", T0);
    expect((await failingUnits(db, "s2", "capture:")).map((u) => [u.unitId, u.failures])).toEqual([["capture:a", 1], ["capture:b", 1]]);
    expect(await isFailingUnit(db, "s2", "capture:a")).toBe(true);
    expect(await isFailingUnit(db, "s2", "capture:")).toBe(false);
    expect(await isFailingUnit(db, "authors", "capture:a")).toBe(false);
    await noteUnitSuccess(db, "s2", "capture:a");
    expect(await isFailingUnit(db, "s2", "capture:a")).toBe(false);
  });
});
