/**
 * 스케줄러 입력 조립(실행 구조 리뉴얼 Task 7) — 정책 두 표·job_runs·hasWork·메모리가 SchedulerInput으로
 * 모이는 자리(PGlite). 판정(pickNextJob)은 Task 3 표 테스트가 본다 — 여기는 "판정이 보는 값이 사실인가".
 * vitest env TZ=UTC라 로컬 시 = UTC 시다(창·자정 판정).
 */
import { beforeEach, describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { jobRuns } from "@/db/schema";
import { JOB_IDS, type JobId, type JobRunStatus } from "@/jobs/ids";
import { CALL_KIND_IDS } from "@/jobs/call-kind-ids";
import { JOB_META } from "@/jobs/registry-meta";
import { requestManual, saveJobPolicy, saveKindPolicy, saveLlmPolicy, pauseProvider, loadJobPolicies, type EffectiveJobPolicy } from "@/jobs/policy";
import { jobVerdict, periodicDue, pickNextJob } from "@/jobs/scheduler";
import { jobBackoffUntil } from "@/jobs/backoff";
import { unitCooldown, clearUnitCooldowns } from "@/jobs/runners/cooldown";
import type { JobCtx } from "@/jobs/runners/types";
import { todayLlmCalls } from "@/jobs/run-record";
import {
  buildSchedulerInput, createDaemonMemory, consumeManual, noteStep, seedDailyCounter, runFactsOf,
  pausedProviders, JOB_TICK_MS, WORK_CACHE_TTL_MS, type RunFactRow, type InputRegistry,
} from "@/jobs/state";

const NOW = new Date("2026-09-23T03:00:00Z");
const H = 3_600_000;
const ago = (h: number) => new Date(NOW.getTime() - h * H);
/** usesProvider=false 잡(수확 — 구 Ollama judge는 2026-09-24 은퇴). 이름을 박지 않고 메타에서 찾는다. */
const NO_PROVIDER_JOB = JOB_IDS.find((id) => !JOB_META[id].usesProvider)!;
/** 회차 잡 = 레지스트리에서 runRound를 가진 잡(주기 잡 — Task 4 디스패치 규약). */
const ROUND = (id: JobId) => JOB_META[id].mode === "periodic";

function fakeRegistry(work: Partial<Record<JobId, number>> = {}, seen: JobId[] = []): InputRegistry {
  return Object.fromEntries(JOB_IDS.map((id) => [id, {
    hasWork: async () => { seen.push(id); return work[id] ?? 0; },
    ...(ROUND(id) ? { runRound: async () => { throw new Error("입력 조립은 실행하지 않는다"); } } : {}),
  }])) as unknown as InputRegistry;
}
const byId = <T extends { id: JobId }>(jobs: T[], id: JobId): T => jobs.find((j) => j.id === id)!;

beforeEach(() => { clearUnitCooldowns(); });

describe("buildSchedulerInput", () => {
  it("빈 DB — 잡 전부(JOB_IDS) · 메타 기본 정책 · 이력 없음 · 창 종일 · 정지 없음 · 총량 없음", async () => {
    const db = await createTestDb();
    const s = await buildSchedulerInput(db, createDaemonMemory(), { now: NOW, registry: fakeRegistry() });
    expect(s.jobs.map((j) => j.id)).toEqual([...JOB_IDS]);
    const note = byId(s.jobs, "note");
    expect(note).toMatchObject({ lastRunAt: null, lastOkAt: null, backoffUntil: null, manual: false, hasWork: 0 });
    expect(note.rateRemaining).toBe(JOB_META.note.defaults.perHour);
    expect(byId(s.jobs, "curate").rateRemaining).toBe(Number.POSITIVE_INFINITY);
    expect(s).toMatchObject({ now: NOW, inWindow: true, paused: { claude: null, codex: null }, dailyRemaining: null, signals: [] });
  });

  it("hasWork — 셈이 그대로 실린다 · 꺼진 잡은 세지 않는다(수동 요청이면 센다)", async () => {
    const db = await createTestDb();
    await saveJobPolicy(db, "enrich", { enabled: false });
    await saveJobPolicy(db, "suggest", { enabled: false });
    await requestManual(db, "suggest");
    const seen: JobId[] = [];
    const s = await buildSchedulerInput(db, createDaemonMemory(),
      { now: NOW, registry: fakeRegistry({ note: 7, enrich: 4, suggest: 2 }, seen) });
    expect(byId(s.jobs, "note").hasWork).toBe(7);
    expect(byId(s.jobs, "enrich").hasWork).toBe(0);
    expect(seen).not.toContain("enrich");
    expect(byId(s.jobs, "suggest")).toMatchObject({ hasWork: 2, manual: true });
  });

  it("판정 R8 — 주기 잡은 도래 전이면 세지 않는다(수동이면 센다) · 이력 없음 = 도래", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "conferences", startedAt: ago(24), finishedAt: ago(23), status: "ok" as const },
      { job: "cwc", startedAt: ago(24), finishedAt: ago(23), status: "ok" as const },
    ]);
    await requestManual(db, "cwc");
    const seen: JobId[] = [];
    const s = await buildSchedulerInput(db, createDaemonMemory(),
      { now: NOW, registry: fakeRegistry({ conferences: 5, cwc: 1, github: 1 }, seen) });
    expect(seen).not.toContain("conferences"); // 어제 성공 — 14일 주기 미도래(비싼 hasWork를 도래 전에 부르지 않는다)
    expect(byId(s.jobs, "conferences").hasWork).toBe(0);
    expect(byId(s.jobs, "cwc").hasWork).toBe(1);    // 미도래지만 수동
    expect(byId(s.jobs, "github").hasWork).toBe(1); // 이력 없음 = 도래
  });

  it("판정 R8 — 배치 잡은 창 밖이면 세지 않는다(창을 안 보는 잡은 센다)", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { windowStartHour: 1, windowEndHour: 5 });
    const seen: JobId[] = [];
    const s = await buildSchedulerInput(db, createDaemonMemory(),
      { now: new Date("2026-09-23T06:00:00Z"), registry: fakeRegistry({ enrich: 3, [NO_PROVIDER_JOB]: 2 }, seen) });
    expect(s.inWindow).toBe(false);
    expect(JOB_META.enrich.usesWindow).toBe(true);
    expect(byId(s.jobs, "enrich").hasWork).toBe(0);
    expect(seen).not.toContain("enrich");
    expect(JOB_META[NO_PROVIDER_JOB].usesWindow).toBe(false);
    expect(byId(s.jobs, NO_PROVIDER_JOB).hasWork).toBe(2);
  });

  it("판정 R8 — 배치 잡은 시간당 상한을 다 쓰면 세지 않는다", async () => {
    const db = await createTestDb();
    await saveJobPolicy(db, "enrich", { perHour: 1 });
    const mem = createDaemonMemory();
    const seen: JobId[] = [];
    await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry({ enrich: 3 }) }); // 링 생성
    noteStep(mem, "enrich", { units: 1, calls: 1 }, NOW);
    const s = await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry({ enrich: 3 }, seen) });
    expect(byId(s.jobs, "enrich")).toMatchObject({ rateRemaining: 0, hasWork: 0 });
    expect(seen).not.toContain("enrich");
  });

  it("hasWork에 넘기는 컨텍스트 — LLM은 못 부르고, 종류 정책(callPolicies)은 열네 종류가 모두 실린다(필수 칸 — 판정이 읽는 것과 같은 값이고 hasWork는 읽지 않는다)", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "codex", fallbackProvider: "claude" });
    const ctxs: JobCtx[] = [];
    const reg = fakeRegistry();
    reg.note = { hasWork: async (ctx) => { ctxs.push(ctx); return 1; } };
    await buildSchedulerInput(db, createDaemonMemory(), { now: NOW, registry: reg });
    expect(ctxs).toHaveLength(1);
    expect(Object.keys(ctxs[0].callPolicies)).toEqual([...CALL_KIND_IDS]);
    expect(ctxs[0].callPolicies.note.primary.provider).toBe("codex"); // 지금의 정책 행으로 푼 값 — 판정이 읽는 종류 정책(아래 묶음)과 같은 값이다
    await expect(ctxs[0].callLlm("note", "p", {})).rejects.toThrow("hasWork는 LLM을 부르지 않는다");
  });

  it("hasWork가 던지면 그 잡만 0 + 로그 — 한 잡의 질의 고장이 판정 전체를 멈추지 않는다", async () => {
    const db = await createTestDb();
    const reg = fakeRegistry({ note: 3 });
    reg.suggest = { hasWork: async () => { throw new Error("boom"); } };
    const logs: string[] = [];
    const s = await buildSchedulerInput(db, createDaemonMemory(), { now: NOW, registry: reg, log: (m) => { logs.push(m); } });
    expect(byId(s.jobs, "suggest").hasWork).toBe(0);
    expect(byId(s.jobs, "note").hasWork).toBe(3);
    expect(logs.some((l) => l.includes(JOB_META.suggest.label) && l.includes("boom"))).toBe(true);
  });

  it("신호는 꺼내며 비우고, run:<id>는 소비될 때까지 수동 표지로 남긴다", async () => {
    const db = await createTestDb();
    const mem = createDaemonMemory();
    mem.signals.push({ kind: "run", jobId: "curate" }, { kind: "tick" });
    const s = await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry() });
    expect(s.signals).toEqual([{ kind: "run", jobId: "curate" }, { kind: "tick" }]);
    expect(mem.signals).toEqual([]);
    expect(byId(s.jobs, "curate").manual).toBe(true);
    const again = await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry() });
    expect(again.signals).toEqual([]);
    expect(byId(again.jobs, "curate").manual).toBe(true); // NOTIFY는 한 번뿐이어도 요청은 소비 전까지 산다
  });

  it("resume:<provider> 신호는 모든 잡의 단위 억제를 비운다(사람이 '지금 다시'라고 했다)", async () => {
    const db = await createTestDb();
    const mem = createDaemonMemory();
    unitCooldown("note").add("p1", NOW);
    unitCooldown("enrich").add("concept:x", NOW);
    mem.signals.push({ kind: "resume", provider: "claude" });
    await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry() });
    expect(unitCooldown("note").shouldSkip("p1", NOW)).toBe(false);
    expect(unitCooldown("enrich").shouldSkip("concept:x", NOW)).toBe(false);
  });

  it("수동 소비 — DB 표지·메모리 표지·그 잡의 단위 억제를 함께 내린다(판정 R14)", async () => {
    const db = await createTestDb();
    const mem = createDaemonMemory();
    await requestManual(db, "note");
    mem.manual.add("note");
    unitCooldown("note").add("p1", NOW);
    unitCooldown("enrich").add("concept:x", NOW);
    const before = await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry() });
    expect(byId(before.jobs, "note").manual).toBe(true);
    await consumeManual(db, mem, "note");
    expect(mem.manual.has("note")).toBe(false);
    expect((await loadJobPolicies(db)).note.manualRequestedAt).toBeNull();
    expect(unitCooldown("note").shouldSkip("p1", NOW)).toBe(false);
    expect(unitCooldown("enrich").shouldSkip("concept:x", NOW)).toBe(true); // 다른 잡의 억제는 그대로
    const after = await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry() });
    expect(byId(after.jobs, "note").manual).toBe(false);
  });

  it("이력 사실 — 마지막 실행 = 최신 행의 종료 · 마지막 성공 = ok 행의 시작 · 백오프는 회차 잡만(주기)", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "cwc", startedAt: ago(30), finishedAt: ago(29), status: "ok" as const },
      { job: "cwc", startedAt: ago(5), finishedAt: ago(5), status: "failed" as const },
      { job: "cwc", startedAt: ago(2), finishedAt: ago(1.5), status: "failed" as const },
      { job: "curate", startedAt: ago(1), finishedAt: ago(1), status: "failed" as const },
      { job: "enrich", startedAt: ago(3), finishedAt: ago(2.5), status: "failed" as const, unitCount: 2 },
    ]);
    const s = await buildSchedulerInput(db, createDaemonMemory(), { now: NOW, registry: fakeRegistry() });
    const cwc = byId(s.jobs, "cwc");
    expect(cwc).toMatchObject({ lastRunAt: ago(1.5), lastOkAt: ago(30) });
    expect(cwc.backoffUntil).not.toBeNull();
    expect(cwc.backoffUntil).toEqual(jobBackoffUntil([
      { startedAt: ago(2), finishedAt: ago(1.5), status: "failed" }, { startedAt: ago(5), finishedAt: ago(5), status: "failed" },
      { startedAt: ago(30), finishedAt: ago(29), status: "ok" },
    ]));
    expect(byId(s.jobs, "curate").backoffUntil).not.toBeNull(); // 주기 회차 잡 — 회차 실패는 백오프
    // 단위 실패는 러너의 단위 억제 몫이다(스펙 §3) — 버킷 행의 failed가 잡 전체를 멈추면 안 된다.
    expect(byId(s.jobs, "enrich")).toMatchObject({ lastRunAt: ago(2.5), backoffUntil: null });
  });

  it("시간당 링 — 끝낸 단위만큼 줄고 · 상한을 바꾸면 최근 기록을 보존해 늘이거나 줄인다", async () => {
    const db = await createTestDb();
    const mem = createDaemonMemory();
    const reg = fakeRegistry();
    await buildSchedulerInput(db, mem, { now: NOW, registry: reg }); // 링 생성
    for (let i = 0; i < 3; i++) noteStep(mem, "enrich", { units: 1, calls: 1 }, NOW);
    noteStep(mem, "enrich", { units: 0, calls: 0 }, NOW); // blocked·빈손 단위는 링을 쓰지 않는다
    const s = await buildSchedulerInput(db, mem, { now: NOW, registry: reg });
    expect(byId(s.jobs, "enrich").rateRemaining).toBe(JOB_META.enrich.defaults.perHour! - 3);
    await saveJobPolicy(db, "enrich", { perHour: 4 });
    const s2 = await buildSchedulerInput(db, mem, { now: NOW, registry: reg });
    expect(byId(s2.jobs, "enrich").rateRemaining).toBe(1); // [저장] 한 번으로 한 시간치 상한을 새로 얻지 않는다
  });

  it("일일 총량 — 공급자 잡의 호출 수만 센다(Ollama 잡 제외)", async () => {
    const db = await createTestDb();
    const mem = createDaemonMemory();
    await saveLlmPolicy(db, { dailyCap: 5 });
    noteStep(mem, "note", { units: 1, calls: 2 }, NOW);
    noteStep(mem, NO_PROVIDER_JOB, { units: 7, calls: 4 }, NOW);
    const s = await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry() });
    expect(s.dailyRemaining).toBe(3);
  });

  it("조용한 시간 창·공급자 정지는 llm_policy에서 읽는다", async () => {
    const db = await createTestDb();
    const until = new Date(NOW.getTime() + 2 * H);
    await saveLlmPolicy(db, { windowStartHour: 1, windowEndHour: 5 });
    await pauseProvider(db, "claude", until);
    const s = await buildSchedulerInput(db, createDaemonMemory(), { now: NOW, registry: fakeRegistry() });
    expect(s.inWindow).toBe(true);
    expect(s.paused).toEqual({ claude: until, codex: null, agy: null });
  });

  it("hasWork 캐시(최종 리뷰 M2 · 재리뷰 N1) — 신호 없는 두 번째 조립은 비싼 셈 잡(cheapBacklog=false)의 hasWork를 다시 부르지 않는다 · 싼 셈 잡은 상시", async () => {
    const db = await createTestDb();
    const mem = createDaemonMemory();
    const seen: JobId[] = [];
    const reg = fakeRegistry({ note: 2, enrich: 3, "verify.author": 4, suggest: 5, github: 1 }, seen);
    mem.signals.push({ kind: "tick" });
    await buildSchedulerInput(db, mem, { now: NOW, registry: reg }); // 신호가 있는 첫 조립 — 전부 센다
    expect(seen).toEqual(expect.arrayContaining(["note", "enrich", "verify.author", "suggest", "github"]));
    seen.length = 0;
    const s = await buildSchedulerInput(db, mem, { now: new Date(NOW.getTime() + 30_000), registry: reg }); // 안전망(신호 0)
    // 싼 셈(cheapBacklog) — 즉시·배치 불문 상시 재계산.
    for (const id of ["note", "verify.author", "suggest"] as const) {
      expect(JOB_META[id].cheapBacklog, id).toBe(true);
      expect(seen, id).toContain(id);
    }
    // 비싼 셈 — 배치(enrich)·주기(github) 모두 캐시.
    for (const id of ["enrich", "github"] as const) {
      expect(JOB_META[id].cheapBacklog, id).toBe(false);
      expect(seen, id).not.toContain(id);
    }
    expect(byId(s.jobs, "enrich").hasWork).toBe(3); // 캐시 값이 판정 입력에 실린다
    expect(byId(s.jobs, "github").hasWork).toBe(1);
  });

  it("hasWork 캐시 수명은 틱 주기와 따로다(브리프 B1) — 5분(실측 근거는 state.ts 주석)", () => {
    expect(WORK_CACHE_TTL_MS).toBe(5 * 60_000);
    expect(WORK_CACHE_TTL_MS).toBeLessThan(JOB_TICK_MS);
  });

  it("hasWork 캐시 — 단위 실행 뒤엔 그 잡만 다시 센다 · TTL 직전은 캐시, WORK_CACHE_TTL_MS 경과면 다시 센다(재리뷰 N7 · 브리프 B1)", async () => {
    const db = await createTestDb();
    const mem = createDaemonMemory();
    const seen: JobId[] = [];
    const reg = fakeRegistry({ enrich: 3, curate: 1 }, seen);
    await buildSchedulerInput(db, mem, { now: NOW, registry: reg });
    noteStep(mem, "enrich", { units: 1, calls: 1 }, NOW); // 한 단위가 돌았다
    seen.length = 0;
    await buildSchedulerInput(db, mem, { now: NOW, registry: reg });
    expect(seen).toContain("enrich");      // 돈 잡은 다시 센다
    expect(seen).not.toContain("curate");  // 안 돈 잡은 캐시
    seen.length = 0;
    await buildSchedulerInput(db, mem, { now: new Date(NOW.getTime() + WORK_CACHE_TTL_MS - 1), registry: reg });
    expect(seen).not.toContain("curate");  // TTL 직전(1ms 전) — 캐시
    seen.length = 0;
    await buildSchedulerInput(db, mem, { now: new Date(NOW.getTime() + WORK_CACHE_TTL_MS), registry: reg });
    expect(seen).toContain("curate");      // TTL 경과 — 신호를 놓친 변화(다른 프로세스의 DB 쓰기)의 상한
  });

  it("hasWork 캐시 — 신호는 종류마다(run:·resume·paper_ready) 비싼 셈을 다시 센다(재리뷰 N7)", async () => {
    const db = await createTestDb();
    const mem = createDaemonMemory();
    const seen: JobId[] = [];
    const reg = fakeRegistry({ enrich: 3, curate: 1 }, seen);
    await buildSchedulerInput(db, mem, { now: NOW, registry: reg }); // 캐시 채움
    const signals = [
      { kind: "run", jobId: "curate" },
      { kind: "resume", provider: "claude" },
      { kind: "paper_ready", paperId: "00000000-0000-0000-0000-000000000001" },
    ] as const;
    for (const sig of signals) {
      seen.length = 0;
      mem.signals.push(sig);
      await buildSchedulerInput(db, mem, { now: NOW, registry: reg });
      expect(seen, sig.kind).toEqual(expect.arrayContaining(["enrich", "curate"]));
      seen.length = 0;
      await buildSchedulerInput(db, mem, { now: NOW, registry: reg }); // 신호가 비워진 다음 조립은 다시 캐시
      expect(seen, `${sig.kind} 뒤`).not.toContain("enrich");
    }
  });

  it("hasWork 캐시 — 셈이 던지면 캐시하지 않는다(다음 조립이 다시 센다 · 그 사이 이전 값도 쓰지 않는다)(재리뷰 N7)", async () => {
    const db = await createTestDb();
    const mem = createDaemonMemory();
    let calls = 0;
    let fail = false;
    const reg = fakeRegistry({});
    reg.enrich = { hasWork: async () => { calls++; if (fail) throw new Error("boom"); return 4; } };
    await buildSchedulerInput(db, mem, { now: NOW, registry: reg }); // 4를 캐시
    mem.signals.push({ kind: "tick" });
    fail = true;
    const s1 = await buildSchedulerInput(db, mem, { now: NOW, registry: reg, log: () => {} }); // 신호 → 다시 셈 → 던짐
    expect(byId(s1.jobs, "enrich").hasWork).toBe(0);
    expect(calls).toBe(2);
    fail = false;
    const s2 = await buildSchedulerInput(db, mem, { now: NOW, registry: reg }); // 신호 0이지만 캐시가 없다 → 다시 센다
    expect(calls).toBe(3);
    expect(byId(s2.jobs, "enrich").hasWork).toBe(4);
  });

  it("only(--job) — 그 잡 하나만 싣는다", async () => {
    const db = await createTestDb();
    const s = await buildSchedulerInput(db, createDaemonMemory(), { now: NOW, only: "verify.author", registry: fakeRegistry() });
    expect(s.jobs.map((j) => j.id)).toEqual(["verify.author"]);
  });
});

describe("seedDailyCounter — 재시작이 일일 총량을 새로 채우지 않게", () => {
  it("오늘(로컬 자정 이후) 행의 llmClaude+llmCodex를 되살린다 — 화면과 같은 todayLlmCalls 한 정의(판정 R35)", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { dailyCap: 10 });
    await db.insert(jobRuns).values([
      { job: "note", startedAt: ago(2), finishedAt: ago(2), status: "ok" as const, unitCount: 2,
        summary: { llmClaude: 2, llmCodex: 1, llmFallbacks: 1 } },
      { job: "curate", startedAt: ago(1), finishedAt: ago(1), status: "ok" as const, summary: { llmClaude: 1 } },
      { job: "note", startedAt: ago(5), finishedAt: ago(5), status: "ok" as const, unitCount: 1,
        summary: { llmClaude: 9 } }, // 어제 22시
    ]);
    const mem = createDaemonMemory();
    expect(await seedDailyCounter(db, mem, NOW)).toBe(4);
    expect(await todayLlmCalls(db, NOW)).toBe(4); // 화면 "오늘 호출"과 같은 수
    const s = await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry() });
    expect(s.dailyRemaining).toBe(6);
  });
});

describe("runFactsOf · pausedProviders (순수)", () => {
  const row = (h: number, status: JobRunStatus, fin: number = h): RunFactRow =>
    ({ startedAt: ago(h), finishedAt: ago(fin), status });

  it("이력이 없으면 전부 null", () => {
    expect(runFactsOf([], true)).toEqual({ lastRunAt: null, lastOkAt: null, lastDoneAt: null, backoffUntil: null });
  });
  // 2026-10-25 후속 5 — s2·authors(주기 1일)가 429 한 건으로 partial이 되면 lastOkAt이 안 움직여 매시간 "도래"였다.
  // 2026-12-02 사용자 "2번은 개선해주고" — S2 수확(s2·authors)은 S2 거절로 못 받은 것이 남은 부분 회차를 "그날 돈 것"으로 치지 않는다.
  it("retryPartial(S2 수확): 처리 1건 이상 partial도 '돌았다'가 아니다 — lastDoneAt = 마지막 ok · 물러남이 끝나면 그날 다시 돈다", () => {
    expect([JOB_META.s2.retryPartial, JOB_META.authors.retryPartial]).toEqual([true, true]);
    const s2 = { meta: JOB_META.s2, policy: { intervalDays: null } as EffectiveJobPolicy };
    const done = (n: number, status: JobRunStatus, h: number): RunFactRow => ({ ...row(h, status), unitCount: n });
    const p5 = [done(5, "partial", 2), done(3, "ok", 30)];
    const facts = runFactsOf(p5, true, true);
    expect(facts).toMatchObject({ lastOkAt: ago(30), lastDoneAt: ago(30) });
    expect(facts.backoffUntil).toEqual(new Date(ago(2).getTime() + H)); // 하루 안 부분 1번 → 1시간
    expect(periodicDue({ ...s2, ...facts }, NOW)).toBe(true); // 주기는 도래 — 대기는 물러남 몫
    // 끝까지 받은 ok 회차가 하루를 다시 센다
    const ok = runFactsOf([done(4, "ok", 1), ...p5], true, true);
    expect([ok.lastDoneAt, ok.backoffUntil]).toEqual([ago(1), null]);
    expect(periodicDue({ ...s2, ...ok }, NOW)).toBe(false);
    // 다른 잡(retryPartial 아님)은 종전대로 — 처리 1건 이상 partial이 "돌았다"
    expect(runFactsOf(p5, true).lastDoneAt).toEqual(ago(2));
  });
  it("주기 판정은 lastDoneAt(ok ∪ 처리 1건 이상 partial) — partial(5건) → 1일 뒤 · partial(0건) → 곧바로 · ok → 1일", () => {
    const s2 = { meta: JOB_META.s2, policy: { intervalDays: null } as EffectiveJobPolicy };
    const done = (n: number, status: JobRunStatus, h: number): RunFactRow => ({ ...row(h, status), unitCount: n });
    const dueAt = (rows: RunFactRow[], at: Date) => periodicDue({ ...s2, ...runFactsOf(rows, true) }, at);
    expect(JOB_META.s2.defaults.intervalDays).toBe(1);
    // 처리 5건 partial — 돌았다: 24시간 동안 도래하지 않는다(그 사이 1단계 백오프는 무관)
    const p5 = [done(5, "partial", 1), done(3, "ok", 30)];
    expect(runFactsOf(p5, true)).toMatchObject({ lastOkAt: ago(30), lastDoneAt: ago(1) });
    expect(dueAt(p5, NOW)).toBe(false);
    expect(dueAt(p5, new Date(ago(1).getTime() + 24 * H - 1))).toBe(false);
    expect(dueAt(p5, new Date(ago(1).getTime() + 24 * H))).toBe(true);
    // 처리 0건 partial(전부 실패) — 돌았다고 치지 않는다: 앞 ok(30시간 전) 기준이라 이미 도래(대기는 백오프 몫)
    const p0 = [done(0, "partial", 1), done(3, "ok", 30)];
    expect(runFactsOf(p0, true).lastDoneAt).toEqual(ago(30));
    expect(dueAt(p0, NOW)).toBe(true);
    expect(dueAt([done(0, "partial", 1)], NOW)).toBe(true); // 성공 기록도 없으면 곧바로
    // 진행 중(finished_at null) partial은 세지 않는다
    expect(runFactsOf([{ ...done(5, "partial", 1), finishedAt: null }], true).lastDoneAt).toBeNull();
    // ok — 처리 수와 무관하게 1일
    const ok = [done(0, "ok", 2)];
    expect(dueAt(ok, NOW)).toBe(false);
    expect(dueAt(ok, new Date(ago(2).getTime() + 24 * H))).toBe(true);
    // lastDoneAt이 없는 옛 조립(테스트 JobState)은 lastOkAt 폴백
    expect(periodicDue({ ...s2, lastOkAt: ago(2) }, NOW)).toBe(false);
  });
  it("회차 잡의 백오프는 Task 3 jobBackoffUntil 한 벌(partial = 다음 틱 — 판정 R12)", () => {
    const rows = [row(1, "partial", 0.5), row(30, "ok")];
    const f = runFactsOf(rows, true);
    expect(f.backoffUntil).toEqual(jobBackoffUntil(rows));
    expect(f.backoffUntil!.getTime()).toBeLessThanOrEqual(ago(1).getTime() + JOB_TICK_MS);
    expect(f.lastRunAt).toEqual(ago(0.5));
    expect(f.lastOkAt).toEqual(ago(30));
  });
  it("한 단위 잡은 백오프가 없다", () => {
    expect(runFactsOf([row(1, "failed"), row(2, "failed")], false).backoffUntil).toBeNull();
  });
  it("pausedProviders — until이 미래인 공급자만(지난 until = 자동 재개 · null = 정지 아님)", () => {
    expect(pausedProviders({ pausedClaudeUntil: new Date(NOW.getTime() + H), pausedCodexUntil: null, pausedAgyUntil: null }, NOW)).toEqual(["claude"]);
    expect(pausedProviders({ pausedClaudeUntil: ago(1), pausedCodexUntil: new Date(NOW.getTime() + H), pausedAgyUntil: null }, NOW)).toEqual(["codex"]);
    expect(pausedProviders({ pausedClaudeUntil: null, pausedCodexUntil: null, pausedAgyUntil: null }, NOW)).toEqual([]);
    expect(pausedProviders({ pausedClaudeUntil: null, pausedCodexUntil: null, pausedAgyUntil: new Date(NOW.getTime() + H) }, NOW)).toEqual(["agy"]);
  });
});

// 호출 종류 정책이 판정에 닿는다(호출 종류 설계 §5 "멈춤 경로") — 입력 조립이 잡 행 · 종류 행 · 전역 행을 **한 번** 읽어 잡 정책과 종류 정책을 같은 행에서 풀고,
// 스케줄러 판정(jobVerdict)이 잡이 부르는 종류 하나라도 쓸 공급자가 없으면 그 잡을 세운다. 안 서면 데몬이 그 잡을 되풀이해 고르고 막힌 단위만 쌓는다.
describe("buildSchedulerInput — 종류 하나가 막히면 그 잡도 선다", () => {
  const later = (hours: number) => new Date(NOW.getTime() + hours * H);

  it("폴백 끔 · 연결 제안 잡이 codex(잡 행) · codex 정지 → 정리 노트 잡도 선다(잡 단위 공급자는 claude로 살아 있다) · 일감 있는 다른 잡이 돈다 · 정지 시각에 풀린다", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "claude", fallbackProvider: null });
    await saveJobPolicy(db, "suggest", { provider: "codex", model: "gpt-6.2-sol", effort: "low" });
    await pauseProvider(db, "codex", later(1));
    const s = await buildSchedulerInput(db, createDaemonMemory(), { now: NOW, registry: fakeRegistry({ note: 3, suggest: 3, enrich: 3 }) });
    const verdict = (id: JobId, at = s) => jobVerdict(byId(at.jobs, id), at);
    expect(byId(s.jobs, "note").policy).toMatchObject({ provider: "claude", fallbackProvider: null }); // 이전 판정이 본 것 — 살아 있다
    expect(verdict("note")).toBe("paused");    // 이어 붙인 연결 제안(집 잡 = 연결 제안 잡 = codex)이 막힌다
    expect(verdict("suggest")).toBe("paused"); // 연결 제안 잡 자체(잡 단위 공급자가 codex)
    expect(verdict("enrich")).toBe("ready");
    expect(pickNextJob(s)).toEqual({ jobId: "enrich", manual: false });
    expect(s.callPolicies.suggest.primary).toMatchObject({ provider: "codex", model: "gpt-6.2-sol", source: "job" });
    expect(s.callPolicies.suggest.fallback).toBeNull();
    expect(verdict("note", { ...s, now: later(1) })).toBe("ready"); // 정지가 끝나는 그 시각 — 재개(isPaused 경계)
  });

  it("같은 행에서 폴백이 켜져 있으면 판정이 그대로다 — 연결 제안은 claude가 폴백으로 받는다(운영 모양)", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "claude", fallbackProvider: "codex" });
    await saveJobPolicy(db, "suggest", { provider: "codex", model: "gpt-6.2-sol", effort: "low" });
    await pauseProvider(db, "codex", later(1));
    const s = await buildSchedulerInput(db, createDaemonMemory(), { now: NOW, registry: fakeRegistry({ note: 3, suggest: 3 }) });
    expect(jobVerdict(byId(s.jobs, "note"), s)).toBe("ready");
    expect(jobVerdict(byId(s.jobs, "suggest"), s)).toBe("ready"); // 잡 단위도 claude가 폴백으로 받는다
    expect(s.callPolicies.suggest.fallback).toMatchObject({ provider: "claude" });
  });

  it("종류 칸(llm_kind_policy)도 읽는다 — 큐레이션 종류가 codex인 행 · 폴백 끔 · codex 정지 → 큐레이션 잡이 선다", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "claude", fallbackProvider: null });
    await saveKindPolicy(db, "curate", { provider: "codex", model: "gpt-6.2-astra", effort: "low" });
    const open = await buildSchedulerInput(db, createDaemonMemory(), { now: NOW, registry: fakeRegistry({ curate: 1 }) });
    expect(jobVerdict(byId(open.jobs, "curate"), open)).toBe("ready"); // 정지가 없으면 돈다
    await pauseProvider(db, "codex", later(2));
    const s = await buildSchedulerInput(db, createDaemonMemory(), { now: NOW, registry: fakeRegistry({ curate: 1 }) });
    expect(s.callPolicies.curate.primary).toMatchObject({ provider: "codex", source: "kind" });
    expect(jobVerdict(byId(s.jobs, "curate"), s)).toBe("paused");
    expect(byId(s.jobs, "curate").policy.provider).toBe("claude"); // 잡 단위 공급자는 그대로 claude
  });

  it("종류가 없는 잡(수확)은 종류 정책이 어떻든 그대로다 · 입력이 종류 열네 개를 모두 싣는다", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "claude", fallbackProvider: null });
    await pauseProvider(db, "claude", later(1));
    await pauseProvider(db, "codex", later(1));
    const s = await buildSchedulerInput(db, createDaemonMemory(), { now: NOW, registry: fakeRegistry({ [NO_PROVIDER_JOB]: 2 }) });
    expect(jobVerdict(byId(s.jobs, NO_PROVIDER_JOB), s)).toBe("ready");
    expect(Object.keys(s.callPolicies)).toEqual([...CALL_KIND_IDS]);
  });
});
