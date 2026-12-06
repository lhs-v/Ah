/**
 * 데몬 걸음 통합(실행 구조 리뉴얼 Task 7 수정 라운드 1) — loop.test.ts는 목으로 순서만 본다. 여기는 **실제**
 * buildSchedulerInput(state) + pickNextJob(scheduler) + run-record + consumeManual/noteStep을 PGlite 위에 잇고,
 * 러너만 가짜 둘(note·suggest)로 바꿔 "한 단위마다 재판정하면 번갈아 돈다"와 "run: 신호 한 번 = 수동 한 번"을
 * 끝에서 끝까지 본다(데몬 파일 scripts/note-run.ts의 loopDeps와 같은 배선).
 */
import { describe, it, expect } from "vitest";
import { desc, eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { jobRuns } from "@/db/schema";
import { JOB_IDS, type JobId } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import {
  loadCallPolicies, loadJobPolicies, loadLlmPolicy, pauseProvider, requestManual, resumeProvider, saveJobPolicy, saveLlmPolicy,
} from "@/jobs/policy";
import { pickNextJob } from "@/jobs/scheduler";
import { createKindCallLlm, routedCallPolicies } from "@/jobs/kind-caller";
import { blockedUnit, trackLlm } from "@/jobs/runners/common";
import type { CallLlm, JobCtx, JobDef, UnitResult } from "@/jobs/runners/types";
import { asLimitError, LimitError } from "@/notes/llm-limit";
import { openRound, closeRound, recordUnitStart, recordUnitEnd } from "@/jobs/run-record";
import {
  buildSchedulerInput, consumeManual, createDaemonMemory, isRoundJob, noteStep, type InputRegistry,
} from "@/jobs/state";
import { drainSteps, executeJob, runLoopStep, type LoopDeps } from "@/jobs/loop";
import { reply } from "./runners/ctx-fixture";

const BASE = new Date("2026-09-23T03:00:00Z").getTime();

describe("drainSteps × 실제 입력 조립·판정·기록(PGlite)", () => {
  it("note·suggest가 한 단위씩 번갈아 돌고, run: 신호 한 번은 수동 한 번으로 소비되며 표지가 내려간다", async () => {
    const db = await createTestDb();
    const mem = createDaemonMemory();
    let t = 0;
    const clock = () => new Date(BASE + (t++) * 60_000); // 호출마다 1분 전진 — 끝낸 시각이 단조 증가
    const work: Partial<Record<JobId, number>> = { note: 5, suggest: 5 };
    const ran: [JobId, boolean][] = [];
    let n = 0;
    const fakeUnit = (id: JobId) => async (): Promise<UnitResult> =>
      ({ status: "ok", unitId: `${id}-${++n}`, counters: { llmClaude: 1 } });
    const defs = Object.fromEntries(JOB_IDS.map((id) => [id, {
      hasWork: async () => work[id] ?? 0,
      ...(JOB_META[id].mode === "periodic"
        ? { runRound: async () => { throw new Error("가짜 — 회차 잡은 뽑히면 안 된다"); } }
        : { runOne: fakeUnit(id) }),
    }])) as unknown as Record<JobId, Pick<JobDef, "hasWork" | "runOne" | "runRound">>;
    const registry = defs as unknown as InputRegistry;
    const deps: LoopDeps = {
      now: clock,
      buildInput: () => buildSchedulerInput(db, mem, { now: clock(), registry }),
      pick: pickNextJob,
      roundJob: (id) => isRoundJob(defs[id]),
      consumeManual: (id) => consumeManual(db, mem, id),
      openRound: (id) => openRound(db, id, clock()),
      recordUnitStart: (id) => recordUnitStart(db, id, clock()),
      run: async (id, manual) => {
        ran.push([id, manual]);
        return executeJob(defs[id], { policy: { provider: "claude" } } as unknown as JobCtx);
      },
      recordUnitEnd: async (open, u, extra) => { await recordUnitEnd(db, open, u, extra, clock()); },
      closeRound: (runId, r, extra) => closeRound(db, runId, r, extra, clock()),
      afterStep: (id, step, now) => noteStep(mem, id, step, now),
      pause: async () => { throw new Error("한도 없음 — 정지하면 안 된다"); },
      log: () => {},
    };

    // ① 둘 다 일감이 있다 — 한 단위마다 재판정하므로 "가장 오래 기다린 잡"이 번갈아 차례를 얻는다.
    await expect(drainSteps(deps, { cap: 3, shouldStop: () => false })).resolves.toEqual({ steps: 3, reason: "cap" });
    const first = ran.map(([id]) => id);
    expect(new Set(first)).toEqual(new Set(["note", "suggest"]));
    expect(first[0]).not.toBe(first[1]);
    expect(first[2]).toBe(first[0]);
    expect(ran.every(([, manual]) => !manual)).toBe(true);
    // 버킷 행: 같은 시간의 두 단위는 한 행에 누적(호출 수도 러너 counters 그대로)
    const [firstRow] = await db.select().from(jobRuns).where(eq(jobRuns.job, first[0])).orderBy(desc(jobRuns.startedAt));
    expect(firstRow).toMatchObject({ unitCount: 2, status: "ok" });
    expect(firstRow.summary).toMatchObject({ unitsOk: 2, llmClaude: 2 });
    expect(mem.daily.count(clock())).toBe(3); // 일일 카운터 = 세 단위의 llmClaude 합

    // ② suggest는 일감 0 — 판정만으로는 안 뽑힌다. run:suggest 신호(+ DB 표지) 한 번이면 수동 한 번만 돈다.
    ran.length = 0;
    work.suggest = 0;
    await requestManual(db, "suggest");
    mem.signals.push({ kind: "run", jobId: "suggest" });
    await expect(drainSteps(deps, { cap: 3, shouldStop: () => false })).resolves.toEqual({ steps: 3, reason: "cap" });
    expect(ran).toEqual([["suggest", true], ["note", false], ["note", false]]);
    expect(mem.manual.has("suggest")).toBe(false);
    expect((await loadJobPolicies(db)).suggest.manualRequestedAt).toBeNull();
  });
});

// 종류 하나가 막힌 잡(호출 종류 설계 §5 "멈춤 경로") — 폴백이 꺼진 설치에서 정리 노트 잡은 claude인데 이어 붙이는 연결 제안(집 잡 = 연결 제안 잡)은 codex로 간다.
// codex가 멈추면 잡 단위 공급자만 보던 판정은 노트 잡을 계속 골랐다: 단위마다 노트 호출은 진짜로 나가고(시간당 상한 우회) 이어 붙인 제안에서 막힌 채 끝나, 걸음마다 행·로그·정지 다시 쓰기가 정지가 끝날 때까지 되풀이됐다.
describe("종류 하나가 막힌 잡 — 되풀이해 고르지 않고, 경합으로 막혀도 정지를 다시 쓰지 않는다(PGlite)", () => {
  const T = new Date(BASE + 3 * 3_600_000); // codex 정지가 끝나는 시각

  async function splitDb() {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "claude", fallback: false });
    await saveJobPolicy(db, "suggest", { provider: "codex", model: "gpt-6.2-sol", effort: "low" });
    return db;
  }

  /** 데몬 걸음과 같은 배선 — 실제 buildSchedulerInput·pickNextJob·run-record·pauseProvider 위에 note 러너만 가짜(trackLlm → blockedUnit, 실제 러너와 같은 모양). */
  function harness(db: Awaited<ReturnType<typeof createTestDb>>, o: {
    /** 걸음의 실행 — 기본은 판정이 통과시킨 잡을 데몬 run()처럼 정책을 새로 읽어 호출기를 닫아 돈다. */
    callLlmFor?: (kindPolicies: Awaited<ReturnType<typeof loadCallPolicies>>, llm: Awaited<ReturnType<typeof loadLlmPolicy>>, at: Date) => CallLlm;
    beforeRun?: () => Promise<void>;
  } = {}) {
    const mem = createDaemonMemory();
    let t = 0;
    const clock = () => new Date(BASE + (t++) * 60_000);
    const ran: JobId[] = [];
    const pauses: string[] = [];
    const noteUnit = async (ctx: JobCtx): Promise<UnitResult> => {
      const llm = trackLlm(ctx);
      try {
        await llm.call("note", "p");
        await llm.call("suggest", "p"); // 정리 노트 잡이 이어 붙이는 연결 제안
        return { status: "ok", unitId: "p1", counters: llm.counters() };
      } catch (e) {
        const limit = asLimitError(e);
        if (limit) return blockedUnit("p1", limit, llm.counters());
        throw e;
      }
    };
    const defs = Object.fromEntries(JOB_IDS.map((id) => [id, {
      hasWork: async () => (id === "note" ? 5 : 0),
      ...(JOB_META[id].mode === "periodic" ? { runRound: async () => { throw new Error("가짜 — 회차 잡은 뽑히면 안 된다"); } } : { runOne: id === "note" ? noteUnit : async () => { throw new Error("note만 돈다"); } }),
    }])) as unknown as Record<JobId, Pick<JobDef, "hasWork" | "runOne" | "runRound">>;
    const registry = defs as unknown as InputRegistry;
    const caller = { forPolicy: () => async () => reply("답") };
    const deps: LoopDeps = {
      now: clock,
      buildInput: () => buildSchedulerInput(db, mem, { now: clock(), registry }),
      pick: pickNextJob,
      roundJob: (id) => isRoundJob(defs[id]),
      consumeManual: (id) => consumeManual(db, mem, id),
      openRound: (id) => openRound(db, id, clock()),
      recordUnitStart: (id) => recordUnitStart(db, id, clock()),
      run: async (id) => {
        ran.push(id);
        await o.beforeRun?.();
        // scripts/note-run.ts run()과 같은 순서 — 정책을 새로 읽고(전역 행 → 종류 정책) 정지를 걸어 호출기와 ctx.callPolicies를 닫는다.
        const llm = await loadLlmPolicy(db);
        const kindPolicies = await loadCallPolicies(db, llm);
        const paused = { claude: llm.pausedClaudeUntil, codex: llm.pausedCodexUntil };
        const at = clock();
        const ctx = {
          policy: { provider: "claude" },
          callLlm: o.callLlmFor ? o.callLlmFor(kindPolicies, llm, at) : createKindCallLlm(kindPolicies, caller, paused, at),
          callPolicies: routedCallPolicies(kindPolicies, paused, at),
        } as unknown as JobCtx;
        return executeJob(defs[id], ctx);
      },
      recordUnitEnd: async (open, u, extra) => { await recordUnitEnd(db, open, u, extra, clock()); },
      closeRound: (runId, r, extra) => closeRound(db, runId, r, extra, clock()),
      afterStep: (id, step, now) => noteStep(mem, id, step, now),
      pause: async (provider, until) => { pauses.push(provider); await pauseProvider(db, provider, until); },
      log: () => {},
    };
    return { deps, ran, pauses, clock };
  }

  it("codex가 멈춘 동안 정리 노트 잡을 한 번도 고르지 않는다 — 걸음 0 · 실행 0 · 행 0 · 정지를 쓰지 않는다(이전: 한 판 50걸음이 정지가 끝날 때까지 30초마다)", async () => {
    const db = await splitDb();
    await pauseProvider(db, "codex", T);
    const h = harness(db);
    await expect(drainSteps(h.deps, { cap: 6, shouldStop: () => false })).resolves.toEqual({ steps: 0, reason: "idle" });
    expect(h.ran).toEqual([]);
    expect(h.pauses).toEqual([]);
    expect(await db.select().from(jobRuns)).toEqual([]);
  });

  it("판정 뒤 정지가 바뀐 경합 — 단위는 blocked로 끝나되 한도로 기록되지 않는다: 걸음 중에 누른 [재개]가 살아남고 이력에 가짜 limit 기록이 없다", async () => {
    const db = await splitDb(); // 판정 때는 정지가 없다 → 노트 잡이 뽑힌다
    const h = harness(db, {
      beforeRun: async () => { await pauseProvider(db, "codex", T); }, // 판정과 실행 사이에 다른 곳(웹)이 codex를 멈췄다 → 이 걸음의 정지 스냅샷에 codex가 들어간다
      callLlmFor: (kindPolicies, llm, at) => {
        const paused = { claude: llm.pausedClaudeUntil, codex: llm.pausedCodexUntil };
        // 노트 호출(claude)이 도는 동안 사람이 codex [재개]를 눌렀다 — 이 걸음의 스냅샷은 낡았다
        const caller = { forPolicy: () => async () => { await resumeProvider(db, "codex"); return reply("답"); } };
        return createKindCallLlm(kindPolicies, caller, paused, at);
      },
    });
    await expect(runLoopStep(h.deps)).resolves.toMatchObject({ kind: "ran", jobId: "note", status: "blocked" });
    expect(h.pauses).toEqual([]);                                         // 정지를 다시 쓰지 않았다
    expect((await loadLlmPolicy(db)).pausedCodexUntil).toBeNull();        // 사람의 [재개]가 낡은 시각으로 덮이지 않았다
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "note"));
    expect(row).toMatchObject({ status: "blocked", unitCount: 1, provider: null }); // 막힌 단위는 공급자 도장을 싣지 않는다(blockedUnit) — 한도가 아니라서 정지 공급자를 지어 싣지도 않는다
    expect(row.summary).toMatchObject({ unitsBlocked: 1, llmClaude: 1 });
    expect(row.summary).not.toHaveProperty("blockedReason"); // 가짜 `limit:codex` 기록이 없다
    expect(row.summary).not.toHaveProperty("resetAt");
  });

  it("대조 — 진짜 한도(연결 제안 호출이 CLI 한도를 만남)는 그대로 정지를 쓰고 `limit:codex`를 기록한다", async () => {
    const db = await splitDb();
    const h = harness(db, {
      callLlmFor: () => async (kind) => {
        if (kind === "suggest") throw new LimitError("codex", T, "usage limit reached");
        return reply("답");
      },
    });
    await expect(runLoopStep(h.deps)).resolves.toMatchObject({ kind: "ran", jobId: "note", status: "blocked" });
    expect(h.pauses).toEqual(["codex"]);
    expect((await loadLlmPolicy(db)).pausedCodexUntil).toEqual(T);
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "note"));
    expect(row.summary).toMatchObject({ unitsBlocked: 1, blockedReason: "limit:codex", resetAt: T.toISOString() });
  });
});
