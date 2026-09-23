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
import { loadJobPolicies, requestManual } from "@/jobs/policy";
import { pickNextJob } from "@/jobs/scheduler";
import type { JobCtx, JobDef, UnitResult } from "@/jobs/runners/types";
import { openRound, closeRound, recordUnitStart, recordUnitEnd } from "@/jobs/run-record";
import {
  buildSchedulerInput, consumeManual, createDaemonMemory, isRoundJob, noteStep, type InputRegistry,
} from "@/jobs/state";
import { drainSteps, executeJob, type LoopDeps } from "@/jobs/loop";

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
      ...(JOB_META[id].mode === "periodic" || id === "judge"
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
