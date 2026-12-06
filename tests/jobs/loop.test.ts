/**
 * 데몬 한 걸음(실행 구조 리뉴얼 Task 7) — 신호 → 입력 → 선택 → 행 열기 → 실행 → 닫기 → (한도면 정지)의
 * **순서**를 목으로 못박는다. 판정(pickNextJob)·기록 SQL(run-record)·입력 조립(state)은 각자 테스트가 있고,
 * 여기는 그 셋을 잇는 배선이 틀리지 않는지만 본다(러너 파일은 import하면 프로세스가 돌아 못 닿는다).
 */
import { describe, it, expect, vi } from "vitest";
import type { LlmProvider } from "@/db/schema";
import { JOB_IDS, type JobId } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import { STATUS_VOCAB } from "@/jobs/status-vocab";
import type { SchedulerInput } from "@/jobs/scheduler";
import { PROVIDER_PAUSE_UNKNOWN_RESET_MS, type EffectiveJobPolicy, type LlmPolicy } from "@/jobs/policy";
import type { JobCtx, JobDef, RoundResult, UnitResult } from "@/jobs/runners/types";
import type { OpenUnit } from "@/jobs/run-record";
import { llmCallSpec } from "@/jobs/llm-call";
import { callPolicies } from "./runners/ctx-fixture";
import { LimitError, ProviderPausedError } from "@/notes/llm-limit";
import {
  runLoopStep, drainSteps, executeJob, formatStepLine, parseRunnerArgs, routedPolicy, createLimitObserver, NO_PROVIDER_BLOCKED,
  advanceProviderStreaks, createProviderBreaker, PROVIDER_FAIL_STREAK,
  type LoopDeps, type StepOutcome, type ProviderCallEvent, type ProviderStreaks,
} from "@/jobs/loop";

const NOW = new Date("2026-09-23T03:00:00Z");
const INPUT = {
  jobs: [], now: NOW, inWindow: true, paused: { claude: null, codex: null }, callPolicies: callPolicies(), dailyRemaining: null, signals: [],
} as SchedulerInput;
const unit = (over: Partial<UnitResult> = {}): UnitResult => ({ status: "ok", unitId: "p1", counters: { deposited: 2 }, ...over });
const round = (over: Partial<RoundResult> = {}): RoundResult => ({ status: "ok", unitCount: 3, counters: { merged: 1 }, ...over });
/** 회차 잡 = runRound를 가진 잡(주기 잡 — Task 4 디스패치 규약, 레지스트리 테스트가 전수 핀). */
const ROUND = (id: JobId) => JOB_META[id].mode === "periodic";
/** usesProvider=false 잡(수확 — 구 Ollama judge는 2026-09-24 은퇴). 이름을 박지 않고 메타에서 찾는다. */
const NO_PROVIDER_JOB = JOB_IDS.find((id) => !JOB_META[id].usesProvider)!;
const OPEN: OpenUnit = { runId: "u-1", created: true, prevFinishedAt: null };

function mkDeps(o: { pick?: { jobId: JobId; manual: boolean } | null; run?: LoopDeps["run"] } = {}) {
  const calls: string[] = [];
  const logs: string[] = [];
  const defaultRun: LoopDeps["run"] = async (id) => {
    calls.push(`run:${id}`);
    return ROUND(id) ? { kind: "round", result: round(), limit: null } : { kind: "unit", result: unit(), limit: null };
  };
  const d: LoopDeps = {
    now: () => NOW,
    buildInput: vi.fn(async () => { calls.push("build"); return INPUT; }),
    pick: vi.fn(() => { calls.push("pick"); return o.pick ?? null; }),
    roundJob: ROUND,
    consumeManual: vi.fn(async (id: JobId) => { calls.push(`consume:${id}`); }),
    openRound: vi.fn(async (id: JobId) => { calls.push(`open:${id}`); return "run-1"; }),
    recordUnitStart: vi.fn(async (id: JobId) => { calls.push(`start:${id}`); return OPEN; }),
    run: vi.fn(o.run ?? defaultRun),
    recordUnitEnd: vi.fn(async (open: OpenUnit) => { calls.push(`end:${open.runId}`); }),
    closeRound: vi.fn(async (runId: string) => { calls.push(`close:${runId}`); }),
    afterStep: vi.fn((id: JobId) => { calls.push(`after:${id}`); }),
    pause: vi.fn(async (p: LlmProvider) => { calls.push(`pause:${p}`); }),
    log: (m: string) => { logs.push(m); },
  };
  return { d, calls, logs };
}

describe("runLoopStep — 한 걸음의 순서", () => {
  it("고를 잡이 없으면 idle — 행·실행·기록·집행·로그 없음(대기로 간다)", async () => {
    const { d, calls, logs } = mkDeps({ pick: null });
    await expect(runLoopStep(d)).resolves.toEqual({ kind: "idle" });
    expect(calls).toEqual(["build", "pick"]);
    expect(logs).toEqual([]);
  });

  it("한 단위 잡: 입력 → 선택 → 버킷 행 열기(진행 중 — R38) → 실행 → 닫기 → 링·일일 집행 → 한 줄 로그", async () => {
    const { d, calls, logs } = mkDeps({ pick: { jobId: "note", manual: false } });
    await expect(runLoopStep(d)).resolves.toEqual({ kind: "ran", jobId: "note", manual: false, status: "ok" });
    expect(calls).toEqual(["build", "pick", "start:note", "run:note", "end:u-1", "after:note"]);
    expect(d.recordUnitEnd).toHaveBeenCalledWith(OPEN, unit(), { limit: null });
    expect(d.afterStep).toHaveBeenCalledWith("note", { units: 1, calls: 0 }, NOW);
    expect(logs).toHaveLength(1);
    expect(logs[0].startsWith(`잡 ${JOB_META.note.label} — ${STATUS_VOCAB.ok.label}`)).toBe(true);
  });

  it("수동 요청은 선택 즉시·행을 열기 **전에** 소비한다(판정 R14 — 실패해도 같은 요청이 다시 최우선이 되지 않게)", async () => {
    const { d, calls, logs } = mkDeps({ pick: { jobId: "note", manual: true } });
    await expect(runLoopStep(d)).resolves.toMatchObject({ kind: "ran", manual: true });
    expect(calls).toEqual(["build", "pick", "consume:note", "start:note", "run:note", "end:u-1", "after:note"]);
    expect(logs[0]).toContain(`수동 요청 소비 — ${JOB_META.note.label}`);
    expect(d.run).toHaveBeenCalledWith("note", true);
  });

  it("주기 잡은 회차 행을 **먼저** 열고(좌초 추적) 결과로 닫는다 — 버킷 기록은 안 탄다", async () => {
    const { d, calls } = mkDeps({ pick: { jobId: "curate", manual: false } });
    await runLoopStep(d);
    expect(calls).toEqual(["build", "pick", "open:curate", "run:curate", "close:run-1", "after:curate"]);
    expect(d.closeRound).toHaveBeenCalledWith("run-1", round(), { limit: null });
    expect(d.recordUnitStart).not.toHaveBeenCalled();
    expect(d.afterStep).toHaveBeenCalledWith("curate", { units: 3, calls: 0 }, NOW);
  });

  it("회차 잡(주기)은 회차 행으로 돌고, 회차가 처리한 수만큼 시간당 링을 쓴다", async () => {
    const { d, calls } = mkDeps({ pick: { jobId: "cwc", manual: false } });
    await runLoopStep(d);
    expect(calls).toEqual(["build", "pick", "open:cwc", "run:cwc", "close:run-1", "after:cwc"]);
    expect(d.afterStep).toHaveBeenCalledWith("cwc", { units: 3, calls: 0 }, NOW);
  });

  it("호출 수는 러너 counters(llmClaude+llmCodex) 한 곳 — 기록엔 결과를 그대로 넘기고 일일 집행도 같은 수(판정 R35)", async () => {
    const counters = { deposited: 1, llmClaude: 1, llmCodex: 1, llmFallbacks: 1 };
    const { d } = mkDeps({
      pick: { jobId: "note", manual: false },
      run: async () => ({ kind: "unit", result: unit({ counters, provider: "codex", model: "gpt-6.2-astra" }), limit: null }),
    });
    await runLoopStep(d);
    expect(d.recordUnitEnd).toHaveBeenCalledWith(OPEN, unit({ counters, provider: "codex", model: "gpt-6.2-astra" }), { limit: null });
    expect(d.afterStep).toHaveBeenCalledWith("note", { units: 1, calls: 2 }, NOW);
  });

  it("단위 partial은 실패도 한도도 아니다 — 링 1칸 · 정지 없음 · 상태 라벨 partial", async () => {
    const { d, logs } = mkDeps({
      pick: { jobId: "verify.author", manual: false },
      run: async () => ({ kind: "unit", result: unit({ status: "partial", unitId: "a/b", error: "auto 버킷 실패" }), limit: null }),
    });
    await expect(runLoopStep(d)).resolves.toMatchObject({ kind: "ran", status: "partial" });
    expect(d.afterStep).toHaveBeenCalledWith("verify.author", { units: 1, calls: 0 }, NOW);
    expect(d.pause).not.toHaveBeenCalled();
    expect(logs.at(-1)).toContain(`${STATUS_VOCAB.partial.label} · ${JOB_META["verify.author"].unit} a/b`);
  });

  it("한도(재설정 시각 있음) → 닫은 뒤 그 시각까지 그 공급자 정지 · 한도 사실을 기록에 넘김 · 단위는 링을 쓰지 않는다 · 로그에 정지 시각", async () => {
    const reset = new Date("2026-09-23T08:00:00Z");
    const { d, calls, logs } = mkDeps({
      pick: { jobId: "note", manual: false },
      run: async () => ({ kind: "unit", result: unit({ status: "blocked", error: "usage limit", provider: "codex", resetAt: reset }),
        limit: { provider: "codex", resetAt: reset } }),
    });
    await expect(runLoopStep(d)).resolves.toMatchObject({ status: "blocked" });
    expect(d.pause).toHaveBeenCalledWith("codex", reset);
    expect(calls.indexOf("pause:codex")).toBeGreaterThan(calls.indexOf("end:u-1"));
    expect(d.recordUnitEnd).toHaveBeenCalledWith(OPEN, expect.anything(), { limit: { provider: "codex", resetAt: reset } });
    expect(d.afterStep).toHaveBeenCalledWith("note", { units: 0, calls: 0 }, NOW);
    expect(logs.at(-1)).toContain(`codex 정지 ~${reset.toISOString()}`);
  });

  it("한도(재설정 미상) → 지금+1h 탐침(판정 R2 — null은 '정지 아님'이라 쓰지 않는다)", async () => {
    const { d } = mkDeps({
      pick: { jobId: "note", manual: false },
      run: async () => ({ kind: "unit", result: unit({ status: "blocked" }), limit: { provider: "claude", resetAt: null } }),
    });
    await runLoopStep(d);
    expect(d.pause).toHaveBeenCalledWith("claude", new Date(NOW.getTime() + PROVIDER_PAUSE_UNKNOWN_RESET_MS));
  });

  it("공급자를 안 쓰는 잡(수확)은 한도 결과가 와도 공급자를 정지하지 않는다", async () => {
    const { d } = mkDeps({
      pick: { jobId: NO_PROVIDER_JOB, manual: false },
      run: async () => ({ kind: "round", result: round({ status: "blocked" }), limit: { provider: "claude", resetAt: null } }),
    });
    await runLoopStep(d);
    expect(d.pause).not.toHaveBeenCalled();
  });

  it("blocker paused의 blocked는 한도가 아니다 — 정지를 쓰지 않고 limit 없이 기록한다(이미 정지 중이라 부르지 않은 막힘 — 정지를 다시 쓰면 그 사이 [재개]가 낡은 시각으로 덮인다)", async () => {
    const { d } = mkDeps({
      pick: { jobId: "note", manual: false },
      run: async () => ({ kind: "unit", result: unit({ status: "blocked", blocker: "paused", error: "쓸 공급자가 정지 중이다" }), limit: null }),
    });
    await expect(runLoopStep(d)).resolves.toMatchObject({ kind: "ran", status: "blocked" });
    expect(d.pause).not.toHaveBeenCalled();
    expect(d.recordUnitEnd).toHaveBeenCalledWith(OPEN, expect.objectContaining({ status: "blocked", blocker: "paused" }), { limit: null });
    expect(d.afterStep).toHaveBeenCalledWith("note", { units: 0, calls: 0 }, NOW); // blocked는 시간당 링을 태우지 않는다
  });

  it("공급자를 안 쓰는 잡의 blocked는 한도를 합성하지 않고 failed로 정규화한다(화면이 공급자 정지로 오독하지 않게)", async () => {
    const { d, logs } = mkDeps({
      pick: { jobId: NO_PROVIDER_JOB, manual: false },
      run: async () => ({
        kind: "round", result: round({ status: "blocked", provider: "claude", error: "ollama busy", resetAt: NOW }),
        limit: { provider: "claude", resetAt: NOW },
      }),
    });
    await expect(runLoopStep(d)).resolves.toMatchObject({ kind: "ran", status: "failed" });
    expect(d.closeRound).toHaveBeenCalledWith("run-1",
      expect.objectContaining({ status: "failed", error: `${NO_PROVIDER_BLOCKED} — ollama busy` }), { limit: null });
    const closed = vi.mocked(d.closeRound).mock.calls[0][1];
    expect(closed).not.toHaveProperty("resetAt");
    expect(d.pause).not.toHaveBeenCalled();
    expect(logs.at(-1)).toContain(STATUS_VOCAB.failed.label);
    expect(logs.at(-1)).not.toContain("정지 ~");
  });

  it("빈손 단위(unitId \"\")는 로그·링 없이 empty — 연 행은 recordUnitEnd가 되돌린다(Task 4 규약)", async () => {
    const { d, calls, logs } = mkDeps({
      pick: { jobId: "note", manual: false },
      run: async (id) => { calls.push(`run:${id}`); return { kind: "unit", result: unit({ unitId: "" }), limit: null }; },
    });
    await expect(runLoopStep(d)).resolves.toEqual({ kind: "empty", jobId: "note" });
    expect(calls).toEqual(["build", "pick", "start:note", "run:note", "end:u-1", "after:note"]);
    expect(d.recordUnitEnd).toHaveBeenCalledWith(OPEN, unit({ unitId: "" }), { limit: null });
    expect(d.afterStep).toHaveBeenCalledWith("note", { units: 0, calls: 0 }, NOW);
    expect(logs).toEqual([]);
  });

  it("실행 배선이 던지면(정책 재독 DB 오류 등) 연 행을 failed로 닫는다 — '진행 중'이 거짓으로 남지 않게(R38)", async () => {
    const { d, calls } = mkDeps({
      pick: { jobId: "note", manual: false },
      run: async () => { throw new Error("db down"); },
    });
    await expect(runLoopStep(d)).resolves.toMatchObject({ kind: "ran", status: "failed" });
    expect(calls).toEqual(["build", "pick", "start:note", "end:u-1", "after:note"]);
    expect(d.recordUnitEnd).toHaveBeenCalledWith(OPEN, expect.objectContaining({ status: "failed", error: "db down" }), { limit: null });
  });

  it("회차 잡인데 단위 결과(또는 그 반대)는 배선 고장 — 연 행을 failed로 닫고 크게 죽는다", async () => {
    const { d } = mkDeps({
      pick: { jobId: "curate", manual: false },
      run: async () => ({ kind: "unit", result: unit(), limit: null }),
    });
    await expect(runLoopStep(d)).rejects.toThrow(/배선/);
    expect(d.closeRound).toHaveBeenCalledWith("run-1", expect.objectContaining({ status: "failed" }), { limit: null });
  });
});

describe("drainSteps — 걸음 반복(데몬 pump·--once 공용)", () => {
  const seqDeps = (n: number) => {
    const { d } = mkDeps();
    let left = n;
    d.pick = () => (left-- > 0 ? { jobId: "note" as JobId, manual: false } : null);
    return d;
  };
  it("idle까지 돈다", async () => {
    await expect(drainSteps(seqDeps(2), { cap: 10, shouldStop: () => false })).resolves.toEqual({ steps: 2, reason: "idle" });
  });
  it("걸음 상한에서 멈춘다(한 판이 루프를 붙잡지 않게)", async () => {
    await expect(drainSteps(seqDeps(99), { cap: 3, shouldStop: () => false })).resolves.toEqual({ steps: 3, reason: "cap" });
  });
  it("종료 요청이면 다음 걸음을 시작하지 않는다", async () => {
    let stop = false;
    const d = seqDeps(99);
    const orig = d.afterStep;
    d.afterStep = (id, step, now) => { orig(id, step, now); stop = true; };
    await expect(drainSteps(d, { cap: 10, shouldStop: () => stop })).resolves.toEqual({ steps: 1, reason: "stop" });
  });
  it("빈손 잡은 그 판의 나머지에서 뺀다(셈과 선별이 어긋난 잡 하나가 한 판을 붙잡지 않게)", async () => {
    const { d } = mkDeps({ run: async () => ({ kind: "unit", result: unit({ unitId: "" }), limit: null }) });
    const jobs = [{ id: "note" }, { id: "enrich" }] as unknown as SchedulerInput["jobs"];
    d.buildInput = async () => ({ ...INPUT, jobs });
    const seen: JobId[][] = [];
    d.pick = (s) => { seen.push(s.jobs.map((j) => j.id)); return s.jobs[0] ? { jobId: s.jobs[0].id, manual: false } : null; };
    await expect(drainSteps(d, { cap: 10, shouldStop: () => false })).resolves.toEqual({ steps: 2, reason: "idle" });
    expect(seen).toEqual([["note", "enrich"], ["enrich"], []]);
  });
});

describe("executeJob — 레지스트리 호출과 한도·실패 정규화(디스패치 = runRound 유무)", () => {
  const ctx = { policy: { provider: "claude" } } as unknown as JobCtx;
  const def = (over: Partial<Pick<JobDef, "runOne" | "runRound">>) => over as Pick<JobDef, "runOne" | "runRound">;
  const reset = new Date("2026-09-23T09:00:00Z");

  it("runOne 결과는 그대로(한도 없음)", async () => {
    await expect(executeJob(def({ runOne: async () => unit() }), ctx))
      .resolves.toEqual({ kind: "unit", result: unit(), limit: null });
  });
  it("runOne이 LimitError를 던지면 blocked + 그 공급자·재설정 시각", async () => {
    const o = await executeJob(def({ runOne: async () => { throw new LimitError("codex", reset, "usage limit reached"); } }), ctx);
    expect(o).toEqual({
      kind: "unit",
      result: { status: "blocked", unitId: "-", counters: {}, provider: "codex", error: "usage limit reached", resetAt: reset },
      limit: { provider: "codex", resetAt: reset },
    });
  });
  // 이미 정지 중이라 부르지 않은 막힘(ProviderPausedError)은 blocked지만 한도가 아니다 — limit을 만들면 데몬이 걸음 처음에 읽은 낡은 시각으로 정지를 다시 쓴다.
  it("runOne이 ProviderPausedError를 던지면 blocked지만 한도가 아니다 — limit 없음 · blocker paused · 공급자·재설정 시각 칸 없음", async () => {
    const o = await executeJob(def({ runOne: async () => { throw new ProviderPausedError("codex", reset, "쓸 공급자가 정지 중이다"); } }), ctx);
    expect(o).toEqual({
      kind: "unit",
      result: { status: "blocked", unitId: "-", counters: {}, error: "쓸 공급자가 정지 중이다", blocker: "paused" },
      limit: null,
    });
  });
  it("runRound가 ProviderPausedError를 던져도 같다 · 러너가 blocker paused 결과를 돌려줘도 한도를 합성하지 않는다(잡의 유효 공급자로 정지를 만들지 않는다)", async () => {
    const o = await executeJob(def({ runRound: async () => { throw new ProviderPausedError("codex", reset, "쓸 공급자가 정지 중이다"); } }), ctx);
    expect(o).toEqual({
      kind: "round",
      result: { status: "blocked", unitCount: 0, counters: {}, error: "쓸 공급자가 정지 중이다", blocker: "paused" },
      limit: null,
    });
    const r = await executeJob(def({ runOne: async () => unit({ status: "blocked", blocker: "paused", error: "쓸 공급자가 정지 중이다" }) }), ctx);
    expect(r.limit).toBeNull();
  });
  it("그 밖의 예외는 failed(사유 보존) — 데몬을 죽이지 않는다", async () => {
    const o = await executeJob(def({ runOne: async () => { throw new Error("db down"); } }), ctx);
    expect(o).toMatchObject({ kind: "unit", result: { status: "failed", error: "db down" }, limit: null });
  });
  it("blocked를 돌려주면 공급자·재설정 시각은 결과의 것, 공급자가 없으면 잡의 유효 공급자", async () => {
    const a = await executeJob(def({ runOne: async () => unit({ status: "blocked", provider: "codex", resetAt: reset }) }), ctx);
    expect(a.limit).toEqual({ provider: "codex", resetAt: reset });
    const b = await executeJob(def({ runOne: async () => unit({ status: "blocked" }) }), ctx);
    expect(b.limit).toEqual({ provider: "claude", resetAt: null });
  });
  it("runRound가 있으면 회차 — 예외는 회차 failed, 한도는 회차 blocked", async () => {
    const f = await executeJob(def({ runRound: async () => { throw new Error("boom"); } }), ctx);
    expect(f).toMatchObject({ kind: "round", result: { status: "failed", unitCount: 0, error: "boom" }, limit: null });
    const b = await executeJob(def({ runRound: async () => { throw new LimitError("claude", null, "limit"); } }), ctx);
    expect(b).toMatchObject({ kind: "round", result: { status: "blocked", provider: "claude" }, limit: { provider: "claude", resetAt: null } });
  });
  it("배선 누락(둘 다 없음)은 failed로 남긴다", async () => {
    await expect(executeJob(def({}), ctx)).resolves.toMatchObject({ kind: "unit", result: { status: "failed" }, limit: null });
  });
});

describe("한도 관찰 승격(최종 리뷰 m1) — onLimit 관찰이 StepOutcome.limit이 되어 걸음 안에서 기다려 정지된다", () => {
  const RESET = new Date(NOW.getTime() + 2 * 3_600_000);

  it("폴백이 답한 단위(결과 ok)도 주 공급자 정지가 행을 닫은 뒤·걸음이 끝나기 전에 DB에 걸린다", async () => {
    const seen = createLimitObserver();
    // 호출기 흉내(llm-call): 주 claude가 한도 → onLimit 관찰 → 폴백 codex가 답한다(호출은 성공).
    const callLlm: JobCtx["callLlm"] = async () => {
      seen.note({ provider: "claude", resetAt: RESET });
      return { text: "ok", provider: "codex", model: "gpt-6.2-sol", effort: null, fellBack: true, usage: null, answeredId: null };
    };
    const ctx = { policy: { provider: "claude" }, callLlm } as unknown as JobCtx;
    const def: Pick<JobDef, "runOne"> = {
      runOne: async (c) => { await c.callLlm("note", "p", {}); return unit({ provider: "codex", counters: { llmCodex: 1, llmFallbacks: 1 } }); },
    };
    const { d, calls } = mkDeps({ pick: { jobId: "note", manual: false }, run: () => executeJob(def, ctx, seen.take) });
    d.pause = vi.fn(async (p: LlmProvider) => {
      calls.push(`pause:${p}`);
      await new Promise((r) => setTimeout(r, 5)); // 저장이 느려도 걸음은 끝을 기다린다(종전 void 흘려보내기의 반대)
      calls.push("pause-saved");
    });

    await expect(runLoopStep(d)).resolves.toMatchObject({ kind: "ran", status: "ok" });
    expect(calls.slice(-4)).toEqual(["end:u-1", "after:note", "pause:claude", "pause-saved"]);
    expect(d.pause).toHaveBeenCalledWith("claude", RESET);
    // 기록은 ok 그대로 — limit은 blocked 형상에만 쓰인다(run-record).
    expect(d.recordUnitEnd).toHaveBeenCalledWith(OPEN, expect.objectContaining({ status: "ok" }), { limit: { provider: "claude", resetAt: RESET } });
    expect(seen.take()).toEqual([]); // 꺼내며 비웠다 — 다음 걸음에 새지 않는다
  });

  it("주·폴백 둘 다 한도(폴백 쪽 blocked) — 기록의 limit은 결과의 것, 다른 공급자 관찰은 alsoLimited로 함께 정지", async () => {
    const seen = createLimitObserver();
    seen.note({ provider: "claude", resetAt: RESET });
    seen.note({ provider: "codex", resetAt: null });
    const ctx = { policy: { provider: "claude" } } as unknown as JobCtx;
    const blocked = unit({ status: "blocked", provider: "codex", resetAt: null, counters: {} });
    const o = await executeJob({ runOne: async () => blocked }, ctx, seen.take);
    expect(o).toMatchObject({ limit: { provider: "codex", resetAt: null }, alsoLimited: [{ provider: "claude", resetAt: RESET }] });
    const { d } = mkDeps({ pick: { jobId: "note", manual: false }, run: async () => o });
    await runLoopStep(d);
    expect(d.pause).toHaveBeenCalledWith("codex", new Date(NOW.getTime() + PROVIDER_PAUSE_UNKNOWN_RESET_MS));
    expect(d.pause).toHaveBeenCalledWith("claude", RESET);
  });
});

describe("routedPolicy — 주 공급자 정지 시 반대편 전역 칸(판정 R11)", () => {
  const policy = {
    jobId: "note", enabled: true, perHour: 20, intervalDays: null, provider: "claude", fallback: true,
    model: "opus", effort: "max", fallbackProvider: "codex", fallbackModel: "gpt-6.2-sol", fallbackEffort: "low",
    manualRequestedAt: null,
  } as EffectiveJobPolicy;
  const llm = {
    claudeModel: "sonnet", claudeEffort: "high", codexModel: "gpt-6.2-sol", codexEffort: "low",
    pausedClaudeUntil: null, pausedCodexUntil: null,
  } as LlmPolicy;
  const LATER = new Date(NOW.getTime() + 3_600_000);

  it("라우팅이 같은 공급자(또는 null)면 정책 그대로", () => {
    expect(routedPolicy(policy, llm, "claude", NOW)).toBe(policy);
    expect(routedPolicy(policy, llm, null, NOW)).toBe(policy);
  });
  it("반대편으로 바꿔 타면 그 공급자의 **전역** 칸 + 폴백 끔 + 다시 물을 칸 없음(이미 전역 칸 — 2026-11-26)", () => {
    expect(routedPolicy(policy, llm, "codex", NOW)).toEqual({ ...policy, provider: "codex", fallback: false, model: "gpt-6.2-sol", effort: "low", escalation: null });
    const codexFirst = { ...policy, provider: "codex" } as EffectiveJobPolicy;
    expect(routedPolicy(codexFirst, llm, "claude", NOW)).toMatchObject({ provider: "claude", fallback: false, model: "sonnet", effort: "high" });
  });
  it("주 생존·폴백 정지 → 폴백을 닫는다: fallback false·폴백 칸 null → 호출 조립의 secondary null(최종 리뷰 M1)", () => {
    const codexPaused = { ...llm, pausedCodexUntil: LATER } as LlmPolicy;
    const r = routedPolicy(policy, codexPaused, "claude", NOW);
    expect(r).toEqual({ ...policy, fallback: false, fallbackProvider: null, fallbackModel: null, fallbackEffort: null });
    expect(llmCallSpec(r).secondary).toBeNull();
    // 대조: 폴백이 살아 있으면 secondary가 조립된다(닫힘은 정지 탓이지 라우팅 탓이 아니다).
    expect(llmCallSpec(routedPolicy(policy, llm, "claude", NOW)).secondary).toMatchObject({ provider: "codex" });
    // 정지 시각이 지났으면(자동 재개 — 경계 포함) 닫지 않는다.
    expect(routedPolicy(policy, { ...llm, pausedCodexUntil: NOW } as LlmPolicy, "claude", NOW)).toBe(policy);
  });
});

describe("formatStepLine — 로그 한 줄 규칙", () => {
  it("상태 라벨·단위·카운터·공급자", () => {
    const o: StepOutcome = { kind: "unit", result: unit({ unitId: "p9", provider: "claude", model: "opus" }), limit: null };
    expect(formatStepLine("note", o, false, null))
      .toBe(`잡 ${JOB_META.note.label} — ${STATUS_VOCAB.ok.label} · ${JOB_META.note.unit} p9 · deposited 2 · claude:opus`);
  });
  it("회차는 처리 수 · 실패는 사유 · 수동 표시", () => {
    const o: StepOutcome = { kind: "round", result: round({ status: "failed", unitCount: 0, counters: {}, error: "boom" }), limit: null };
    expect(formatStepLine("cwc", o, true, null))
      .toBe(`잡 ${JOB_META.cwc.label} — ${STATUS_VOCAB.failed.label} · 처리 0 · 사유 boom · 수동`);
  });
  it("한도는 정지 공급자·시각", () => {
    const until = new Date("2026-09-23T04:00:00Z");
    const o: StepOutcome = { kind: "unit", result: unit({ status: "blocked", counters: {} }), limit: { provider: "claude", resetAt: null } };
    expect(formatStepLine("note", o, false, until)).toContain("→ claude 정지 ~2026-09-23T04:00:00.000Z");
  });
});

describe("parseRunnerArgs — 러너 인자는 --once·--job 둘뿐", () => {
  const argv = (...a: string[]) => ["node", "scripts/note-run.ts", ...a];
  it("인자 없음 = 데몬", () => { expect(parseRunnerArgs(argv())).toEqual({ once: false, job: null }); });
  it("--once · --job <id> · --job=<id>", () => {
    expect(parseRunnerArgs(argv("--once"))).toEqual({ once: true, job: null });
    expect(parseRunnerArgs(argv("--once", "--job", "verify.author"))).toEqual({ once: true, job: "verify.author" });
    expect(parseRunnerArgs(argv("--job=curate"))).toEqual({ once: false, job: "curate" });
  });
  it("모르는 잡 id·값 누락은 거부", () => {
    expect(() => parseRunnerArgs(argv("--job", "notes"))).toThrow(/--job 값/);
    expect(() => parseRunnerArgs(argv("--job"))).toThrow(/--job 값/);
  });
  it("그 밖의 인자는 거부 — 예산·모델·공급자는 정책이 정한다(오타가 조용히 무시되지 않게)", () => {
    expect(() => parseRunnerArgs(argv("--limit", "5"))).toThrow(/알 수 없는 인자/);
    expect(() => parseRunnerArgs(argv("--provider", "codex"))).toThrow(/알 수 없는 인자/);
  });
});

/**
 * 한도가 아닌 공급자 고장의 회로 차단(10-05) — 인증 만료·CLI 고장·5xx는 한도가 아니라 정지가 안 걸려, 큐의 다음 단위가 곧바로 같은
 * 벽을 두드렸다(구 기록: 하루 511회 연속 실패). 서로 다른 단위의 연속 호출 실패 3회면 그 공급자를 1시간 정지한다.
 */
describe("advanceProviderStreaks — 순수 판정", () => {
  const fail = (provider: LlmProvider): ProviderCallEvent => ({ provider, ok: false });
  const ok = (provider: LlmProvider): ProviderCallEvent => ({ provider, ok: true });
  /** 걸음들을 차례로 먹여 걸음별 tripped를 낸다. */
  function feed(steps: [string, ProviderCallEvent[]][]): LlmProvider[][] {
    let s: ProviderStreaks = new Map();
    return steps.map(([unit, events]) => {
      const r = advanceProviderStreaks(s, unit, events);
      s = r.next;
      return r.tripped;
    });
  }

  it("상수: 연속 3회", () => { expect(PROVIDER_FAIL_STREAK).toBe(3); });

  it("서로 다른 단위가 연속 3회 실패하면 세 번째 걸음에서 그 공급자만 걸린다", () => {
    expect(feed([["note:p1", [fail("claude")]], ["note:p2", [fail("claude")]], ["enrich:m1", [fail("claude")]]]))
      .toEqual([[], [], ["claude"]]);
  });

  it("성공 한 번이면 0 — 다시 세 번이 필요하다", () => {
    expect(feed([
      ["note:p1", [fail("claude")]], ["note:p2", [fail("claude")]], ["note:p3", [ok("claude")]],
      ["note:p4", [fail("claude")]], ["note:p5", [fail("claude")]], ["note:p6", [fail("claude")]],
    ])).toEqual([[], [], [], [], [], ["claude"]]);
  });

  it("같은 단위의 재시도는 '서로 다른 단위'가 아니다 — 올리지 않는다", () => {
    expect(feed([["note:p1", [fail("claude")]], ["note:p1", [fail("claude")]], ["note:p1", [fail("claude")]], ["note:p2", [fail("claude")]]]))
      .toEqual([[], [], [], []]);
  });

  it("한 걸음 안의 여러 호출은 최대 +1 — 마지막 관찰이 성공이면 0", () => {
    expect(feed([["curate:r1", [fail("claude"), fail("claude"), fail("claude")]]])).toEqual([[]]);
    expect(feed([["note:p1", [fail("claude")]], ["note:p2", [fail("claude")]], ["note:p3", [fail("claude"), ok("claude")]], ["note:p4", [fail("claude")]]]))
      .toEqual([[], [], [], []]);
  });

  it("공급자마다 따로 — 주 고장·폴백 응답이 이어지면 주만 걸린다 · 관찰이 없는 걸음(못 읽은 답·DB 실패)은 세지 않는다", () => {
    const fb = [fail("claude"), ok("codex")];
    expect(feed([["note:p1", fb], ["note:p2", []], ["note:p3", fb], ["note:p4", fb]])).toEqual([[], [], [], ["claude"]]);
  });

  it("걸린 뒤에는 0에서 다시 센다", () => {
    const f = (u: string): [string, ProviderCallEvent[]] => [u, [fail("codex")]];
    expect(feed([f("a"), f("b"), f("c"), f("d"), f("e"), f("f")])).toEqual([[], [], ["codex"], [], [], ["codex"]]);
  });
});

// 2026-10-19 잡 실패 조사 B2 — 회로가 걸릴 정도면 단위 탓이 아니다: 그 연속 구간에 단위들이 받은 +1을 되돌린다(10-16 cyclegan 5회 포기 실사고).
describe("advanceProviderStreaks — 단위 실패 되돌리기 목록(undo)", () => {
  const fail = (provider: LlmProvider): ProviderCallEvent => ({ provider, ok: false });
  const ok = (provider: LlmProvider): ProviderCallEvent => ({ provider, ok: true });
  const n = (unitId: string) => ({ job: "enrich" as const, unitId });
  function feed(steps: [string, ProviderCallEvent[], ReturnType<typeof n>[]][]) {
    let s: ProviderStreaks = new Map();
    return steps.map(([unit, events, noted]) => {
      const r = advanceProviderStreaks(s, unit, events, noted);
      s = r.next;
      return r.undo.map((u) => u.unitId);
    });
  }

  it("세 단위 연속 실패로 걸리는 걸음에서 구간의 +1 셋을 전부 낸다 — 걸리기 전 걸음은 빈 목록", () => {
    expect(feed([["a", [fail("claude")], [n("a")]], ["b", [fail("claude")], [n("b")]], ["c", [fail("claude")], [n("c")]]]))
      .toEqual([[], [], ["a", "b", "c"]]);
  });

  it("성공 한 번이 구간을 비운다 — 그 앞의 실패(+1)는 단위 탓일 수 있어 그대로", () => {
    expect(feed([
      ["a", [fail("claude")], [n("a")]], ["b", [ok("claude")], []],
      ["c", [fail("claude")], [n("c")]], ["d", [fail("claude")], [n("d")]], ["e", [fail("claude")], [n("e")]],
    ])).toEqual([[], [], [], [], ["c", "d", "e"]]);
  });

  it("같은 단위의 재시도(+1)도 구간에 든다 · 두 공급자 구간에 같은 항목이 있어도 한 번만 되돌린다", () => {
    expect(feed([["a", [fail("claude")], [n("a")]], ["a", [fail("claude")], [n("a")]], ["b", [fail("claude")], [n("b")]], ["c", [fail("claude")], [n("c")]]]))
      .toEqual([[], [], [], ["a", "a", "b", "c"]]);
    const both = [fail("claude"), fail("codex")];
    const x = [n("x")], y = [n("y")], z = [n("z")];
    let s: ProviderStreaks = new Map();
    const undos: string[][] = [];
    for (const [u, noted] of [["x", x], ["y", y], ["z", z]] as const) {
      const r = advanceProviderStreaks(s, u, both, noted);
      s = r.next;
      undos.push(r.undo.map((v) => v.unitId));
    }
    expect(undos).toEqual([[], [], ["x", "y", "z"]]); // 두 공급자가 같이 걸려도 x·y·z 한 번씩
    expect([...s.values()].every((v) => (v.noted ?? []).length === 0)).toBe(true);
  });
});

describe("runLoopStep — 한도 아닌 공급자 고장의 정지", () => {
  const failed = (unitId: string): StepOutcome => ({
    kind: "unit", result: unit({ status: "failed", unitId, error: "Command failed: 401" }), limit: null,
    providerEvents: [{ provider: "claude", ok: false }],
  });

  it("서로 다른 단위 3회 연속 실패 → 행을 닫은 뒤 그 공급자를 지금+1h 정지 · 로그 한 줄", async () => {
    const breaker = createProviderBreaker();
    const ids = ["p1", "p2", "p3"];
    const { d, calls, logs } = mkDeps({ pick: { jobId: "note", manual: false }, run: async () => failed(ids.shift()!) });
    d.breaker = breaker;
    await runLoopStep(d);
    await runLoopStep(d);
    expect(d.pause).not.toHaveBeenCalled();
    await runLoopStep(d);
    expect(d.pause).toHaveBeenCalledTimes(1);
    expect(d.pause).toHaveBeenCalledWith("claude", new Date(NOW.getTime() + PROVIDER_PAUSE_UNKNOWN_RESET_MS));
    expect(calls.slice(-3)).toEqual(["end:u-1", "after:note", "pause:claude"]); // 기록 뒤 · 다음 입력 전
    expect(logs.at(-1)).toContain("공급자 claude 연속 실패 3회 — 60분 정지");
  });

  it("못 읽은 답(호출은 성공)은 공급자 고장이 아니다 — 실패 단위가 이어져도 정지하지 않는다", async () => {
    const { d } = mkDeps({
      pick: { jobId: "note", manual: false },
      run: async () => ({ kind: "unit", result: unit({ status: "failed", unitId: `p${Math.random()}`, error: "JSON 아님" }), limit: null,
        providerEvents: [{ provider: "claude", ok: true }] }),
    });
    d.breaker = createProviderBreaker();
    for (let i = 0; i < 5; i++) await runLoopStep(d);
    expect(d.pause).not.toHaveBeenCalled();
  });

  it("공급자를 안 쓰는 잡은 판정하지 않는다 · breaker가 없으면 종전 그대로", async () => {
    const step = vi.fn(() => ({ tripped: ["claude" as const], undo: [] }));
    const a = mkDeps({ pick: { jobId: NO_PROVIDER_JOB, manual: false } });
    a.d.breaker = { step };
    await runLoopStep(a.d);
    expect(step).not.toHaveBeenCalled();
    const ids = ["p1", "p2", "p3"];
    const b = mkDeps({ pick: { jobId: "note", manual: false }, run: async () => failed(ids.shift()!) });
    for (let i = 0; i < 3; i++) await runLoopStep(b.d);
    expect(b.d.pause).not.toHaveBeenCalled();
  });

  it("executeJob은 걸음 동안의 관찰(onResult)을 결과에 싣는다 — 없으면 칸도 없다", async () => {
    const def: Pick<JobDef, "runOne"> = { runOne: async () => unit() };
    const ctx = { policy: { provider: "claude" } } as JobCtx;
    const breaker = createProviderBreaker();
    breaker.note({ provider: "codex", ok: false });
    expect((await executeJob(def, ctx, () => [], breaker.take)).providerEvents).toEqual([{ provider: "codex", ok: false }]);
    expect(await executeJob(def, ctx, () => [], breaker.take)).not.toHaveProperty("providerEvents");
  });
});
