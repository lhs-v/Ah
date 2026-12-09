/**
 * /status/jobs 표 로더(실행 구조 리뉴얼 Task 8 · 스펙 §5·§6) — PGlite에 사실을 심고 JobRowView·RunView·상단 띠를 읽는다.
 * hasWork는 주입한다: 레지스트리 hasWork의 술어는 Task 4·5 테스트 몫이고, 여기서는 "싼 잡만 묻나(R40)·숫자가
 * 표에 실리나·던지면 그 행만 비나"를 본다(기본 경로 스모크는 tests/api/jobs-routes.test.ts의 GET이 탄다).
 * 행 픽스처는 Task 7이 쓰는 모양 그대로다 — 버킷 행(summary에 units*·lastUnitId, 단위가 도는 동안 finished_at
 * null — R38) · 회차 행(열린 채 시작) · blocked 고정 형상 { blockedReason: "limit:<p>", resetAt }(R37).
 * 시계는 로컬 시각으로 고정한다 — "오늘 호출"의 자정이 로컬 기준(Task 7 todayLlmCalls)이라 같은 시계로 심어야 한다.
 */
import { describe, it, expect, vi } from "vitest";
import { sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type { Db } from "@/db/client";
import { createTestDb, type TestDb } from "../helpers/db";
import { jobPolicy, jobRuns, llmKindPolicy, llmPolicy, methods, NOTE_RUNNER_LOCK_KEY, papers } from "@/db/schema";
import {
  loadJobsState, loadKindWeek, loadJobTurn, loadRecentRunsByJob, loadDaemonView, cadenceOf, toRunView, RECENT_RUNS_LIMIT, daemonLockHeld,
  type JobsStateView, type LoadJobsStateDeps,
} from "@/jobs/view";
import { markDaemonStart, markDaemonStop, markDaemonTick, TICK_STALE_MS } from "@/jobs/heartbeat";
import { summarizeRun } from "@/jobs/summary";
import { JOB_META, JOB_ORDER, jobLabelOf } from "@/jobs/registry-meta";
import type { JobId } from "@/jobs/ids";
import { CALL_KIND_IDS } from "@/jobs/call-kind-ids";
import type { JobCtx } from "@/jobs/runners/types";
import { installedRecommendations, loadJobPolicies, loadLlmPolicy, pauseProvider, saveJobPolicy, saveKindPolicy, saveLlmPolicy } from "@/jobs/policy";
import { RECOMMENDATIONS } from "@/jobs/model-recommendations";
import { jobBackoffUntil } from "@/jobs/backoff";
import { todayLlmCalls } from "@/jobs/run-record";
import { JOB_REGISTRY } from "@/jobs/registry";
import { CALL_KINDS } from "@/jobs/call-kinds";
import { parseCodexModelsCache } from "@/jobs/model-watch";
import { emptyKindTally, type KindTally } from "@/jobs/kind-tally";

const NOW = new Date(2026, 8, 23, 15, 0, 0); // 로컬 2026-09-23 15:00
const min = (n: number) => new Date(NOW.getTime() + n * 60_000);
const DAY = 86_400_000;
/** Task 7 버킷 행 summary 고정 칸(러너 counters와 합쳐 싣는다). */
const bucket = (ok: number, failed = 0, blocked = 0) =>
  ({ unitsOk: ok, unitsFailed: failed, unitsBlocked: blocked, lastUnitId: "p" });

const load = (db: TestDb, deps: LoadJobsStateDeps = {}) =>
  loadJobsState(db, NOW, { hasWork: async () => 0, ...deps });
const job = (s: JobsStateView, id: JobId) => s.jobs.find((j) => j.id === id)!;
const lock = (db: TestDb) => db.execute(sql`select pg_try_advisory_lock(${sql.raw(String(NOTE_RUNNER_LOCK_KEY))})`);
const unlock = (db: TestDb) => db.execute(sql`select pg_advisory_unlock(${sql.raw(String(NOTE_RUNNER_LOCK_KEY))})`);

describe("loadJobsState — 표 데이터", () => {
  it("빈 DB: 14행이 JOB_ORDER 순서 · 전부 idle · 이력 없음 · 데몬 없음 · 주기 잡은 '지금 도래' · 백로그는 싼 잡만", async () => {
    const db = await createTestDb();
    const s = await load(db);
    expect(s.jobs.map((j) => j.id)).toEqual([...JOB_ORDER]);
    for (const j of s.jobs) {
      expect(j.status).toBe("idle");
      expect(j.last).toBeNull();
      expect(j.overrides).toBe(false);
      expect(j.label).toBe(JOB_META[j.id].label);
      expect(j.describe).toEqual(JOB_META[j.id].describe);
      const backlog = JOB_META[j.id].cheapBacklog ? { backlog: 0 } : {};
      if (j.mode === "periodic") expect(j.next).toEqual({ ...backlog, at: NOW.toISOString() });
      else expect(j.next).toEqual(backlog);
    }
    expect(s.daemon).toEqual({
      alive: false, lockHeld: false, tickAt: null, startedAt: null, tickStale: false, lastWork: null,
    });
    expect(s.today).toEqual({ calls: 0, cap: null });
    expect(s.providers).toEqual({
      claude: { pausedUntil: null, estimated: false }, codex: { pausedUntil: null, estimated: false }, agy: { pausedUntil: null, estimated: false },
    });
    expect(s.recent).toEqual([]);
  });

  it("데몬 가동 = advisory lock 7101을 누가 쥐고 있나(pg_locks) — 풀면 곧바로 꺼짐", async () => {
    const db = await createTestDb();
    await lock(db);
    expect((await load(db)).daemon).toMatchObject({ alive: true, lockHeld: true });
    await unlock(db);
    expect((await load(db)).daemon).toMatchObject({ alive: false, lockHeld: false });
  });

  // 2026-12-03 새 설치 리허설: 같은 PostgreSQL에 Ah DB가 둘이면(시험 설치본 · 옮겨 온 서재) 데몬을 띄우지 않은 DB의 /status/jobs가
  // "데몬 가동 · 잠금 보유"라고 했다 — pg_locks는 서버 전체 표라 다른 DB의 잠금 7101까지 셌다. advisory lock은 DB마다 따로다.
  // PGlite에는 DB가 하나뿐이라 다른 DB의 잠금을 심을 수 없다 — 질의가 지금 DB로 좁히는지를 SQL로 본다(위 it이 실제 잠금 동작을 본다).
  it("다른 DB의 잠금은 세지 않는다 — pg_locks를 지금 DB(current_database)로 좁힌다", async () => {
    const seen: string[] = [];
    const fake = { execute: async (q: SQL) => { seen.push(new PgDialect().sqlToQuery(q).sql); return [{ n: 0 }]; } } as unknown as Db;
    await daemonLockHeld(fake);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatch(/\bdatabase\s*=\s*\(\s*select oid from pg_database where datname\s*=\s*current_database\(\)\s*\)/);
  });

  it("off · blocked · 덮어쓰기 — 정지는 그 잡의 **유효** 공급자만 막고, 공급자를 안 쓰는 잡은 안 막는다(폴백 끔)", async () => {
    const db = await createTestDb();
    await loadLlmPolicy(db);
    await db.update(llmPolicy).set({ fallbackProvider: null }); // 폴백이 켜져 있으면 폴백 공급자가 받는다(다음 it)
    await db.insert(jobPolicy).values([
      { jobId: "curate", enabled: false },
      { jobId: "enrich", provider: "codex" }, // "다르게" — 이 잡만 codex
    ]);
    await pauseProvider(db, "claude", min(60));
    const s = await load(db);
    expect(job(s, "curate").status).toBe("off");
    expect(job(s, "note").status).toBe("blocked");  // 전역 claude
    expect(job(s, "enrich").status).toBe("idle");   // 덮어쓴 codex는 정지 아님
    expect(job(s, "enrich").overrides).toBe(true);
    expect(job(s, "enrich").policy.provider).toBe("codex");
    expect(job(s, "cwc").status).toBe("idle");      // 수확 — usesProvider false
    expect(job(s, "note").overrides).toBe(false);
    expect(s.providers.claude.pausedUntil).toBe(min(60).toISOString());
  });

  it("raw = job_policy 행 그대로(Task 9 수정 라운드 1 M1) — policy는 전역·기본값을 푼 유효값, raw는 null을 null로 · 행이 없으면 전부 null", async () => {
    const db = await createTestDb();
    await loadLlmPolicy(db);
    await db.update(llmPolicy).set({ claudeModel: "opus", claudeEffort: "high" });
    const at = new Date("2026-09-22T01:02:03Z");
    await db.insert(jobPolicy).values([
      {
        jobId: "enrich", provider: "claude", model: null, effort: "low", perHour: 7, updatedAt: at,
        fallbackProvider: "codex", fallbackModel: "gpt-6.2-sol", fallbackEffort: null,
      },
    ]);
    const s = await load(db);
    const enrich = job(s, "enrich");
    expect(enrich.raw).toEqual({
      perHour: 7, intervalDays: null, provider: "claude", model: null, effort: "low", updatedAt: at.toISOString(),
      fallbackProvider: "codex", fallbackModel: "gpt-6.2-sol", fallbackEffort: null,
    });
    expect(enrich.policy.model).toBe("opus"); // 유효값은 전역 칸을 상속 — raw는 "전역 따름"(null) 그대로
    expect(enrich.overrides).toBe(true);
    expect(job(s, "note").raw).toEqual({
      perHour: null, intervalDays: null, provider: null, model: null, effort: null,
      fallbackProvider: null, fallbackModel: null, fallbackEffort: null, updatedAt: null,
    });
    expect(job(s, "note").policy.perHour).toBe(JOB_META.note.defaults.perHour ?? null); // 유효값은 메타 기본값
  });

  it("지난 정지 시각은 정지가 아니다 · 폴백이 켜져 있으면 주 공급자 정지에도 잡은 막히지 않는다(R11 routeProvider)", async () => {
    const db = await createTestDb();
    await pauseProvider(db, "codex", min(-1));
    const s = await load(db);
    expect(s.providers.codex).toEqual({ pausedUntil: null, estimated: false });
    expect(job(s, "note").status).toBe("idle");
    await pauseProvider(db, "claude", min(60)); // 기본 fallback=true · codex 살아 있음
    const f = await load(db);
    expect(job(f, "note").status).toBe("idle");
    await pauseProvider(db, "codex", min(60)); // 둘 다 정지 → 막힘
    expect(job(await load(db), "note").status).toBe("blocked");
  });

  // 데몬 판정(scheduler blockingProvider)과 같은 규칙 — 잡이 부르는 종류 하나라도 쓸 공급자가 없으면 그 잡은 데몬이 안 고르므로 화면도 막힘이다("화면은 대기인데 데몬은 선다"가 없게).
  it("종류 하나가 막힌 잡도 막힘이다 — 폴백 끔 · 연결 제안 잡이 codex · codex 정지 → 정리 노트 잡은 claude가 살아 있어도 blocked · 폴백이 켜져 있으면 idle · 인박스의 잡 줄도 같다", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "claude", fallbackProvider: null });
    await saveJobPolicy(db, "suggest", { provider: "codex", model: "gpt-6.2-sol", effort: "low" });
    await pauseProvider(db, "codex", min(60));
    const s = await load(db);
    expect(job(s, "note").status).toBe("blocked");     // 이어 붙이는 연결 제안(집 잡 = 연결 제안 잡)이 codex다
    expect(job(s, "note").policy.provider).toBe("claude"); // 잡 단위 공급자만 보면 살아 있다 — 이전 화면은 여기서 idle이었다
    expect(job(s, "suggest").status).toBe("blocked");
    expect(job(s, "enrich").status).toBe("idle");
    expect(job(s, "cwc").status).toBe("idle");         // 수확 — 종류 없음
    expect((await loadJobTurn(db, "note", NOW)).row.status).toBe("blocked");
    await saveLlmPolicy(db, { fallbackProvider: "codex" }); // 폴백이 켜지면 claude(전역 주 — 연결 제안 잡의 codex와 다른 첫 공급자)가 연결 제안을 받는다
    expect(job(await load(db), "note").status).toBe("idle");
    expect((await loadJobTurn(db, "note", NOW)).row.status).toBe("idle");
  });

  it("estimated(R2·R37): 그 공급자의 **최신 활동** 한도 기록의 resetAt이 정지 시각과 같으면 확정 — resetAt null(+1h 경로)·기록 없음이면 추정", async () => {
    const db = await createTestDb();
    const reset = min(90);
    await db.insert(jobRuns).values([
      // 버킷 행 — 시작은 이르지만 마지막 활동(finished_at)이 가장 늦다: 이 행이 최신 한도 기록이다
      { job: "note", startedAt: min(-50), finishedAt: min(-9), status: "blocked", provider: "claude", unitCount: 3,
        summary: { doneA: 2, ...bucket(2, 0, 1), blockedReason: "limit:claude", resetAt: reset.toISOString() } },
      // 더 늦게 시작했지만 먼저 끝난 다른 잡의 한도 기록(resetAt 미상) — 시작 순으로 고르면 이것이 뽑혀 틀린다
      { job: "enrich", startedAt: min(-20), finishedAt: min(-19), status: "blocked", provider: "claude", unitCount: 1,
        summary: { ...bucket(0, 0, 1), blockedReason: "limit:claude", resetAt: null } },
      { job: "curate", startedAt: min(-5), finishedAt: min(-4), status: "blocked", provider: "codex",
        summary: { called: 1, calls: 0, candidates: 0, blockedReason: "limit:codex", resetAt: null } },
    ]);
    await pauseProvider(db, "claude", reset);
    await pauseProvider(db, "codex", null, NOW); // R2: now + 1h
    const s = await load(db);
    expect(s.providers.claude).toEqual({ pausedUntil: reset.toISOString(), estimated: false });
    expect(s.providers.codex).toEqual({ pausedUntil: min(60).toISOString(), estimated: true });
    // 기록이 전혀 없는 정지(0051 백필분·폴백이 받아 blocked 행이 안 생긴 한도)도 추정 — 모르면 추정이라 말한다
    const bare = await createTestDb();
    await pauseProvider(bare, "claude", min(30));
    expect((await load(bare)).providers.claude.estimated).toBe(true);
    // 기록의 resetAt이 정지 시각과 다른 순간이면 추정 — 정지가 다른 경로(+1h 탐침·수동 재정지)로 덮인 것이다(수정 라운드 1 m5)
    const other = await createTestDb();
    await other.insert(jobRuns).values({
      job: "note", startedAt: min(-10), finishedAt: min(-9), status: "blocked", provider: "claude", unitCount: 1,
      summary: { ...bucket(0, 0, 1), blockedReason: "limit:claude", resetAt: min(90).toISOString() },
    });
    await pauseProvider(other, "claude", min(60));
    expect((await load(other)).providers.claude).toEqual({ pausedUntil: min(60).toISOString(), estimated: true });
  });

  it("열린 행의 활동 = 지금(수정 라운드 1 m2) — 다시 연 버킷 행 때문에 lastWork가 과거로 튀지 않고, 그 행의 한도 기록이 최신이다 · 데몬이 없으면 열린 행은 좌초라 started_at", async () => {
    const db = await createTestDb();
    const reset = min(45);
    await db.insert(jobRuns).values([
      // 50분 전에 연 이번 시간 버킷 — 앞 단위가 막혔고(재설정 시각을 앎) 지금 다음 단위가 도는 중(finished_at null)
      { job: "note", status: "ok", startedAt: min(-50), unitCount: 2,
        summary: { doneA: 1, ...bucket(1, 0, 1), blockedReason: "limit:claude", resetAt: reset.toISOString() } },
      // 5분 전에 닫힌 다른 잡의 한도 기록(재설정 미상) — coalesce(finished_at, started_at) 순이면 이것이 뽑혀 틀린다
      { job: "enrich", startedAt: min(-6), finishedAt: min(-5), status: "blocked", unitCount: 1,
        summary: { ...bucket(0, 0, 1), blockedReason: "limit:claude", resetAt: null } },
    ]);
    await pauseProvider(db, "claude", reset);
    const dead = await load(db);
    // 데몬이 없으면 열린 note 행은 좌초 — 활동 시각은 started_at(-50)이라 5분 전에 닫힌 enrich 행이 최신이다
    expect(dead.daemon.lastWork).toEqual({
      at: min(-5).toISOString(), job: "enrich", label: JOB_META.enrich.label, status: "blocked",
    });
    expect(dead.providers.claude.estimated).toBe(false); // 열린 행이 최신 한도 기록
    await lock(db);
    const live = await load(db);
    // 데몬 가동 중의 열린 행 = 지금 도는 작업(status는 자리값이라 싣지 않고 "running")
    expect(live.daemon.lastWork).toEqual({
      at: NOW.toISOString(), job: "note", label: JOB_META.note.label, status: "running",
    });
    await unlock(db);
  });

  it("backoff(R39): 회차 잡만 데몬과 같은 판정(jobBackoffUntil — partial은 다음 틱 1단계) · 버킷 잡의 failed는 백오프가 아니다", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "github", startedAt: min(-30), finishedAt: min(-29), status: "failed", summary: { error: "boom" } },
      { job: "cwc", startedAt: min(-20), finishedAt: min(-19), status: "partial", summary: { done: 2, failed: 1, error: "일시 실패 1건" } },
      // 한 시간 버킷이 전부 실패 — 단위 억제는 데몬 메모리 몫이라 표는 백오프를 모른다(데몬도 잡을 멈추지 않는다)
      { job: "note", startedAt: min(-40), finishedAt: min(-10), status: "failed", unitCount: 2,
        summary: { failed: 2, ...bucket(0, 2), lastError: "parse" } },
    ]);
    const s = await load(db);
    const gh = jobBackoffUntil([{ startedAt: min(-30), finishedAt: min(-29), status: "failed" }])!;
    expect(gh.getTime()).toBeGreaterThan(NOW.getTime()); // 전제: 1단계 대기 안
    expect(job(s, "github").status).toBe("backoff");
    expect(job(s, "github").next.at).toBe(gh.toISOString());
    expect(job(s, "github").last).toEqual({ at: min(-30).toISOString(), summary: "오류: boom", status: "failed" });
    const cwc = jobBackoffUntil([{ startedAt: min(-20), finishedAt: min(-19), status: "partial" }])!;
    expect(job(s, "cwc").status).toBe("backoff");
    expect(job(s, "cwc").next.at).toBe(cwc.toISOString());
    expect(JOB_REGISTRY.note.runRound).toBeUndefined(); // 전제: note는 단위(버킷) 잡
    expect(job(s, "note").status).toBe("idle");
    expect(job(s, "note").next.at).toBeUndefined();
    expect(job(s, "note").last?.summary).toBe(`${JOB_META.note.unit} 2 · 실패 2 · 마지막 실패: parse`);
  });

  it("running(R38): 미완 행(열린 회차 · 단위가 도는 동안 다시 열린 버킷) ∧ 데몬 가동 — 데몬이 없으면 좌초일 뿐 '진행 중'이 아니다", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "rebuild", status: "ok", startedAt: min(-5) }, // 열린 회차 행(finishedAt null)
      { job: "note", status: "ok", startedAt: min(-40), unitCount: 2, summary: { doneA: 2, ...bucket(2) } }, // 다시 열린 버킷
    ]);
    const dead = await load(db);
    expect(job(dead, "note").status).toBe("idle");
    // 회차 잡의 좌초 행은 데몬 판정 그대로 실패로 센다(다음 기동의 abortUnfinishedRuns가 aborted로 닫는다 — 재기동 증폭 방지)
    expect(job(dead, "rebuild").status).toBe("backoff");
    await lock(db);
    const live = await load(db);
    expect(job(live, "rebuild").status).toBe("running");
    expect(job(live, "rebuild").next.at).toBe(NOW.toISOString()); // 도는 회차에는 백오프 시각을 싣지 않는다(성공 이력 없음 → 지금 도래)
    expect(job(live, "note").status).toBe("running");
    await unlock(db);
  });

  it("last: 마지막 **종결** 행의 시각·요약(summarizeRun 한 벌)·상태 — 미완 행은 last가 아니다", async () => {
    const db = await createTestDb();
    const summary = { doneV: 2, vProfiled: 2, ...bucket(2) };
    await db.insert(jobRuns).values([
      { job: "verify.author", startedAt: min(-120), finishedAt: min(-119), status: "ok", summary: { doneV: 1, ...bucket(1) }, unitCount: 1 },
      { job: "verify.author", startedAt: min(-60), finishedAt: min(-10), status: "ok", summary, unitCount: 2 },
      { job: "verify.author", status: "ok", startedAt: min(-2), summary: bucket(0) }, // 이번 시간 버킷 — 첫 단위가 도는 중
    ]);
    const last = job(await load(db), "verify.author").last!;
    expect(last.at).toBe(min(-60).toISOString());
    expect(last.status).toBe("ok");
    expect(last.summary).toBe(summarizeRun("verify.author", summary, 2));
    expect(last.summary).toContain("저자 프로필 2");
  });

  it("시간당 상한 도달(웹 파생) — 최근 60분 안에 끝난 행의 unit_count 합 ≥ perHour면 next.rateResetAt = 창 안 가장 이른 finished_at + 60분 · 9면 없음 · 61분 전 행은 창 밖", async () => {
    const world = async (lastUnits: number) => {
      const db = await createTestDb();
      await db.insert(jobPolicy).values({ jobId: "enrich", perHour: 10 });
      await db.insert(jobRuns).values([
        { job: "enrich", startedAt: min(-70), finishedAt: min(-61), status: "ok", unitCount: 5 }, // 창 밖 — 세면 합이 넘친다
        { job: "enrich", startedAt: min(-50), finishedAt: min(-45), status: "ok", unitCount: 6 },
        { job: "enrich", startedAt: min(-20), finishedAt: min(-15), status: "ok", unitCount: lastUnits },
        { job: "cwc", startedAt: min(-10), finishedAt: min(-5), status: "ok", unitCount: 99 }, // 주기 잡 — 상한 없음
      ]);
      return load(db);
    };
    const full = await world(4);
    expect(job(full, "enrich").next.rateResetAt).toBe(min(15).toISOString()); // min(-45) + 60분
    expect(job(full, "enrich").status).toBe("idle"); // 상한은 상태가 아니라 "다음" 칸의 사실이다
    expect(job(full, "cwc").next).not.toHaveProperty("rateResetAt");
    expect(job(await world(3), "enrich").next).not.toHaveProperty("rateResetAt"); // 합 9 < 10
  });

  it("시간당 상한 경계 — 정확히 60분 전에 끝난 행은 창 밖 · 열린 행(finished_at null)은 세지 않고 있으면 rateResetAt을 싣지 않는다", async () => {
    const db = await createTestDb();
    await db.insert(jobPolicy).values({ jobId: "enrich", perHour: 10 });
    await db.insert(jobRuns).values([
      { job: "enrich", startedAt: min(-70), finishedAt: min(-60), status: "ok", unitCount: 5 }, // 정확히 60분 전 — 창 밖
      { job: "enrich", startedAt: min(-50), finishedAt: min(-45), status: "ok", unitCount: 6 },
      { job: "enrich", startedAt: min(-20), finishedAt: min(-15), status: "ok", unitCount: 3 },
    ]);
    expect(job(await load(db), "enrich").next).not.toHaveProperty("rateResetAt"); // 6 + 3 = 9 < 10
    // 열린 행: unit_count가 커도 "끝낸" 단위가 아니고, 열려 있는 동안은 상한이 아니다(도는 중)
    await db.insert(jobRuns).values({ job: "enrich", status: "ok", startedAt: min(-2), unitCount: 50 });
    expect(job(await load(db), "enrich").next).not.toHaveProperty("rateResetAt");
    // 그 행이 닫히면 합 59 ≥ 10 — 창 안 가장 이른 finished_at(min(-45)) + 60분
    await db.update(jobRuns).set({ finishedAt: min(-1), status: "ok" }).where(sql`finished_at is null`);
    expect(job(await load(db), "enrich").next.rateResetAt).toBe(min(15).toISOString());
    // 열린 행이 있으면 합이 이미 넘어도 싣지 않는다
    await db.insert(jobRuns).values({ job: "enrich", status: "ok", startedAt: min(0), unitCount: 0 });
    expect(job(await load(db), "enrich").next).not.toHaveProperty("rateResetAt");
  });

  it("주기 잡의 다음 = 마지막 성공 + intervalDays(정책 값)", async () => {
    const db = await createTestDb();
    const okAt = new Date(NOW.getTime() - 2 * DAY);
    await db.insert(jobRuns).values({ job: "cwc", startedAt: okAt, finishedAt: okAt, status: "ok" });
    const days = (await loadJobPolicies(db)).cwc.intervalDays!;
    expect(job(await load(db), "cwc").next.at).toBe(new Date(okAt.getTime() + days * DAY).toISOString());
  });

  it("hasWork는 싼 잡만 묻는다(R40 cheapBacklog) · 행마다 — 던진 잡은 backlog만 비고 표는 산다", async () => {
    const db = await createTestDb();
    const asked: JobId[] = [];
    const s = await load(db, {
      hasWork: async (id) => {
        asked.push(id);
        if (id === "verify.benchmark") throw new Error("selector down");
        return id === "note" ? 3 : 0;
      },
    });
    expect(new Set(asked)).toEqual(new Set(JOB_ORDER.filter((id) => JOB_META[id].cheapBacklog)));
    expect(JOB_META.enrich.cheapBacklog).toBe(false); // 전제: 전수 스캔 잡
    expect(job(s, "note").next.backlog).toBe(3);
    expect(job(s, "verify.benchmark").next.backlog).toBeUndefined(); // 던짐
    expect(job(s, "verify.author").next.backlog).toBe(0);
    expect(job(s, "enrich").next).not.toHaveProperty("backlog"); // 비싼 잡 — 화면 "—"
    expect(job(s, "authors").next).not.toHaveProperty("backlog");
  });

  it("기본 hasWork의 웹 컨텍스트 — LLM은 못 부르고, 종류 정책(callPolicies)은 열네 종류가 모두 실린다(필수 칸 · 전역 행으로 푼 값)", async () => {
    const db = await createTestDb();
    await db.insert(llmPolicy).values({ id: "default", provider: "codex", fallbackProvider: "claude" });
    const seen: JobCtx[] = [];
    const spy = vi.spyOn(JOB_REGISTRY.note, "hasWork").mockImplementation(async (ctx) => { seen.push(ctx); return 4; });
    try {
      const s = await loadJobsState(db, NOW); // hasWork를 주입하지 않는다 — 기본 경로(레지스트리 hasWork + webCtx)
      expect(job(s, "note").next.backlog).toBe(4);
    } finally {
      spy.mockRestore();
    }
    expect(seen).toHaveLength(1);
    expect(Object.keys(seen[0].callPolicies)).toEqual([...CALL_KIND_IDS]);
    expect(seen[0].callPolicies.note.primary.provider).toBe("codex"); // 지금의 전역 행으로 푼 값
    await expect(seen[0].callLlm("note", "p", {})).rejects.toThrow("웹 서버는 LLM·임베딩을 부르지 않는다");
  });

  it("커버리지 — 목표 최대 나이가 있는 수확 잡 넷에만 일수로 · 지연 판정 · 로더가 던지면 범위만 비고 표는 산다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      // 22일 23시간 59분 전 — 일수는 올림이라 23(coverage.ts ageDays)
      { title: "A", s2Id: "s2-a", s2FetchedAt: new Date(NOW.getTime() - 23 * DAY + 60_000) },
      { title: "C", s2Id: "s2-c", s2FetchedAt: new Date(NOW.getTime() - 21 * DAY) },
      { title: "B", s2Id: "s2-b" },
    ]);
    const s = await load(db);
    expect(s.jobs.filter((j) => j.coverage != null).map((j) => j.id)).toEqual(["cwc", "github", "s2", "authors"]);
    expect(job(s, "s2").coverage).toEqual({
      oldestDays: 23, never: 1, stale: 2, targets: 3, targetDays: 10, achievableDays: 10, budgetBound: false, state: "stale",
    });
    expect(job(s, "cwc").coverage).toEqual({
      oldestDays: null, never: 0, stale: 0, targets: 0, targetDays: 14, achievableDays: 14, budgetBound: false, state: "ok",
    });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = await load(db, { loadCoverage: async () => { throw new Error("coverage down"); } });
    expect(broken.jobs).toHaveLength(JOB_ORDER.length);
    expect(broken.jobs.every((j) => !("coverage" in j))).toBe(true);
    expect(errSpy).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
  });

  it("커버리지 '예산으로는 P일'은 그 잡의 유효 주기로 다시 잰다 — github 주기 3·대상 300·예산 50 → 18일(캐시 값은 매일 기준 6)", async () => {
    const db = await createTestDb();
    await db.insert(jobPolicy).values({ jobId: "github", intervalDays: 3 });
    const base = { oldestAt: null, never: 0, stale: 0, roundSize: 1, budget: null, achievableDays: 1 };
    const fake = {
      s2: { ...base, job: "s2", targets: 0, targetDays: 10, achievableDays: 10 },
      cwc: { ...base, job: "cwc", targets: 0, targetDays: 14, achievableDays: 14 },
      github: { ...base, job: "github", targets: 300, targetDays: 4, roundSize: 75, budget: 50, achievableDays: 6 },
      authors: { ...base, job: "authors", targets: 0, targetDays: 7, achievableDays: 7 },
    } as const;
    const s = await load(db, { loadCoverage: async () => fake });
    expect(job(s, "github").coverage).toMatchObject({ achievableDays: 18, budgetBound: true });
    expect(job(s, "authors").coverage).toMatchObject({ achievableDays: 7, budgetBound: false }); // 예산 없음 · 매일 한 회차 → 목표 그대로
  });

  /** 한 바퀴에 얼마나 걸리나(10-05) — curate는 회차 선별과 같은 함수를 굴린 회차 수, 시간당 상한 잡은 백로그 ÷ 상한. */
  it("소요 — curate: 안 본 개념을 유효 주기로 굴린 회차 수 · 없으면 0 · 로더가 던지면 그 줄만 빈다", async () => {
    const db = await createTestDb();
    // 방금 생긴 269종 — 주기 7일이면 60·60·60·60·29로 다섯 회차(tests/curate/candidates.test.ts의 표와 같은 수).
    const fresh = Array.from({ length: 269 }, () => NOW);
    const s = await load(db, { loadFreshCreatedAts: async () => fresh, countRecheckBacklog: async () => 98 });
    // recheck = 다시 볼 개념 수(이미 실렸지만 개별로 안 봤거나 본문이 바뀐 것) — 한 바퀴 계산과 별개로 그대로 실린다.
    expect(job(s, "curate").pace).toEqual({ kind: "curate", fresh: 269, batches: 2, batchSize: 30, rounds: 5, days: 35, more: false, recheck: 98 });
    // 주기를 14일로 늘리면 회차마다 몫이 커진다(기한 35일은 그대로) — 세 회차.
    await db.insert(jobPolicy).values({ jobId: "curate", intervalDays: 14 });
    expect(job(await load(db, { loadFreshCreatedAts: async () => fresh }), "curate").pace).toMatchObject({ rounds: 3, days: 42 });
    // 실제 로더(빈 DB) — 안 본 개념 없음 · 다시 볼 개념 없음.
    expect(job(await load(db), "curate").pace).toEqual({ kind: "curate", fresh: 0, batches: 0, batchSize: 30, rounds: 0, days: 0, more: false, recheck: 0 });
    // 실제 로더(count 질의) — 이미 실렸고 개별 기록이 없는 개념 하나 · 개별로 본 지문 그대로인 개념 하나(임베딩 없음 = "").
    await db.insert(methods).values([
      { name: "다시 볼 개념", slug: "to-recheck", curatedAt: NOW },
      { name: "조용한 개념", slug: "quiet", curatedAt: NOW, curatedTextHash: "" },
    ]);
    expect(job(await load(db), "curate").pace).toMatchObject({ fresh: 0, recheck: 1 });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = await load(db, { loadFreshCreatedAts: async () => { throw new Error("methods down"); } });
    expect(job(broken, "curate")).not.toHaveProperty("pace");
    expect(broken.jobs).toHaveLength(JOB_ORDER.length);
    errSpy.mockRestore();
  });

  it("소요 — 시간당 상한이 있는 LLM 잡: ⌈백로그 ÷ 상한⌉시간 · 백로그 0·상한 없음·수확 잡이면 줄 없음 · 창이 하루 일부면 날수", async () => {
    const db = await createTestDb();
    await db.insert(jobPolicy).values([{ jobId: "note", perHour: 5 }, { jobId: "verify.author", perHour: 4 }]);
    const hasWork = async (id: JobId) => (id === "note" ? 12 : id === "verify.author" ? 500 : id === "spotlight" ? 3 : 0);
    const s = await load(db, { hasWork });
    expect(job(s, "note").pace).toEqual({
      kind: "rate", backlog: 12, unit: JOB_META.note.unit, perHour: 5, hours: 3, windowHours: null, days: null, atLeast: false,
    });
    // 검증 잡의 백로그는 VERIFY_COUNT_PEEK(500)까지만 센다 — 닿으면 "이상".
    expect(job(s, "verify.author").pace).toMatchObject({ backlog: 500, hours: 125, atLeast: true });
    expect(job(s, "suggest")).not.toHaveProperty("pace");   // 백로그 0
    expect(job(s, "spotlight")).not.toHaveProperty("pace"); // LLM 잡이 아니다
    expect(job(s, "s2")).not.toHaveProperty("pace");
    // 조용한 시간 창 22~4시(6시간) — 창을 지키는 잡은 그만큼 날수가 는다.
    await loadLlmPolicy(db);
    await db.update(llmPolicy).set({ windowStartHour: 22, windowEndHour: 4 });
    const w = await load(db, { hasWork });
    expect(job(w, "note").pace).toMatchObject(JOB_META.note.usesWindow ? { hours: 3, windowHours: 6, days: 1 } : { windowHours: null, days: null });
    expect(job(w, "verify.author").pace).toMatchObject({ hours: 125, windowHours: 6, days: 21 });
  });

  it("오늘 호출 = Task 7 todayLlmCalls 한 벌(llmClaude+llmCodex · 로컬 자정 이후 — R35) · 상한 = llm_policy.daily_cap", async () => {
    const db = await createTestDb();
    await loadLlmPolicy(db); // 기본 행
    await db.update(llmPolicy).set({ dailyCap: 100 });
    await db.insert(jobRuns).values([
      { job: "note", status: "ok", startedAt: min(-60), finishedAt: min(-59), unitCount: 1,
        summary: { doneA: 1, llmClaude: 2, llmCodex: 0, llmFallbacks: 0, ...bucket(1) } }, // note 1단위 = 호출 2
      { job: "curate", status: "ok", startedAt: min(-30), finishedAt: min(-29), unitCount: 1,
        summary: { called: 1, calls: 1, llmClaude: 0, llmCodex: 1, llmFallbacks: 1 } }, // 폴백은 답한 쪽 칸에 이미 있다
      { job: "verify.author", status: "ok", startedAt: min(-20), finishedAt: min(-19), unitCount: 3,
        summary: { doneV: 3, ...bucket(3) } }, // auto 단위 — 호출 0
      { job: "note", status: "ok", startedAt: new Date(2026, 8, 22, 23, 0), finishedAt: new Date(2026, 8, 22, 23, 30), unitCount: 1,
        summary: { doneA: 1, llmClaude: 7, ...bucket(1) } }, // 어제
    ]);
    const s = await load(db);
    expect(s.today).toEqual({ calls: 3, cap: 100 }); // unit_count 합(5)이 아니다
    expect(s.today.calls).toBe(await todayLlmCalls(db, NOW)); // 데몬 시드와 같은 함수
  });

  it("recent: RunView 형상 · 구 행 라벨(jobLabelOf) · 미완 행 = finishedAt null + '진행 중' · 잡 필터 · lastWork = 최신 활동", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "notes", status: "ok", startedAt: min(-300), finishedAt: min(-290), summary: { doneA: 1 } },
      { job: "note", status: "ok", startedAt: min(-60), finishedAt: min(-58), summary: { doneA: 2, ...bucket(2) }, unitCount: 2, provider: "codex", model: "gpt-6.2-astra" },
      { job: "curate", status: "ok", startedAt: min(-3) },
      // 가장 이르게 시작했지만 가장 늦게 활동한 버킷 행 — lastWork는 이 행의 finished_at이다
      { job: "enrich", status: "ok", startedAt: min(-400), finishedAt: min(-1), summary: { doneD: 1, ...bucket(1) }, unitCount: 1 },
    ]);
    const s = await load(db);
    expect(s.recent.map((r) => r.job)).toEqual(["curate", "note", "notes", "enrich"]);
    expect(s.recent[0]).toMatchObject({ summary: "진행 중", finishedAt: null, durationMs: null });
    expect(s.recent[1]).toMatchObject({
      status: "ok", provider: "codex", model: "gpt-6.2-astra",
      durationMs: 2 * 60_000, summary: summarizeRun("note", { doneA: 2 }, 2),
    });
    expect(s.recent[1]).not.toHaveProperty("unitCount"); // R18 형상 — 단위 수는 요약 머리에
    expect(s.recent[2]).toMatchObject({ label: jobLabelOf("notes"), summary: "정리 노트 1", provider: null });
    expect(s.daemon.lastWork).toEqual({ at: min(-1).toISOString(), job: "enrich", label: JOB_META.enrich.label, status: "ok" });
    const only = await load(db, { job: "notes" });
    expect(only.recent.map((r) => r.job)).toEqual(["notes"]);
    expect(only.daemon.lastWork?.at).toBe(min(-1).toISOString()); // 필터와 무관하게 전 잡 기준
  });

  it(`recent는 최근 ${RECENT_RUNS_LIMIT}행까지(§5)`, async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values(
      Array.from({ length: RECENT_RUNS_LIMIT + 5 }, (_, i) => ({
        job: "cwc" as const, status: "ok" as const, startedAt: min(-1000 + i), finishedAt: min(-1000 + i),
      })),
    );
    const s = await load(db);
    expect(s.recent.length).toBe(RECENT_RUNS_LIMIT);
    expect(s.recent[0].startedAt).toBe(min(-1000 + RECENT_RUNS_LIMIT + 4).toISOString());
  });
});

describe("loadRecentRunsByJob — 잡 행 펼침 '최근 5'(R23)", () => {
  it("그 잡만 · 최신 먼저 · 기본 5행 · RunView 형상(toRunView 한 벌)", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      ...Array.from({ length: 7 }, (_, i) => ({
        job: "enrich" as const, status: "ok" as const, startedAt: min(-100 + i), finishedAt: min(-100 + i), summary: { doneD: 1 }, unitCount: 1,
      })),
      { job: "note" as const, status: "ok", startedAt: min(-1), finishedAt: min(-1) },
    ]);
    const rows = await loadRecentRunsByJob(db, "enrich");
    expect(rows.length).toBe(5);
    expect(rows.every((r) => r.job === "enrich")).toBe(true);
    expect(rows[0].startedAt).toBe(min(-94).toISOString());
    expect(rows[0].summary).toBe(summarizeRun("enrich", { doneD: 1 }, 1));
    expect(await loadRecentRunsByJob(db, "enrich", 2)).toHaveLength(2);
  });
});

describe("cadenceOf · toRunView", () => {
  it("주기 = N일마다 · 즉시·배치 = 시간당 상한 · 창은 usesWindow 잡에만, 하루 종일(0·0)이면 안 적는다", async () => {
    const db = await createTestDb();
    const llm0 = await loadLlmPolicy(db);
    const p = await loadJobPolicies(db);
    expect(cadenceOf(JOB_META.cwc, p.cwc, llm0)).toBe(`${p.cwc.intervalDays}일마다`);
    expect(cadenceOf(JOB_META.conferences, p.conferences, llm0)).toBe(`${p.conferences.intervalDays}일마다`);
    expect(cadenceOf(JOB_META.note, p.note, llm0)).toBe(`도착 즉시 · 시간당 ≤${p.note.perHour}`);
    expect(cadenceOf(JOB_META.enrich, p.enrich, llm0)).toBe(`배치 · 시간당 ≤${p.enrich.perHour}`);
    await db.update(llmPolicy).set({ windowStartHour: 22, windowEndHour: 6 });
    const llm = await loadLlmPolicy(db);
    expect(cadenceOf(JOB_META.enrich, p.enrich, llm)).toBe(`배치 · 시간당 ≤${p.enrich.perHour} · 22~6시`);
    expect(cadenceOf(JOB_META.note, p.note, llm)).toBe(`도착 즉시 · 시간당 ≤${p.note.perHour}`); // 즉시 잡은 창 밖
  });

  it("toRunView: 라벨 = jobLabelOf(R27) · 소요 = 종결 − 시작 · 요약 = summarizeRun(job, summary, unitCount) — 구 judge 행(은퇴 2026-09-24)도 이력으로 읽힌다", async () => {
    const db = await createTestDb();
    const [r] = await db.insert(jobRuns).values({
      job: "judge", startedAt: min(-10), finishedAt: min(-7), status: "ok",
      summary: { judged: 5, promoted: 1 }, unitCount: 5, provider: "ollama", model: "qwen3:14b",
    }).returning();
    expect(toRunView(r)).toEqual({
      id: r.id, job: "judge", label: jobLabelOf("judge"),
      startedAt: min(-10).toISOString(), finishedAt: min(-7).toISOString(), durationMs: 3 * 60_000,
      status: "ok", summary: summarizeRun("judge", { judged: 5, promoted: 1 }, 5),
      provider: "ollama", model: "qwen3:14b",
    });
  });

  it("toRunView 공급자 칸(판정 b): 공급자를 안 쓰는 잡 행의 claude/codex는 무시 — 'blocked 정규화' 찌꺼기를 화면이 오독하지 않게", async () => {
    const db = await createTestDb();
    const rows = await db.insert(jobRuns).values([
      { job: "cwc", startedAt: min(-10), finishedAt: min(-9), status: "failed", provider: "claude", summary: { error: "공급자 없는 잡의 blocked" } },
      { job: "note", status: "ok", startedAt: min(-8), finishedAt: min(-7), provider: "codex", model: "gpt-6.2-astra" },
      { job: "notes", status: "ok", startedAt: min(-6), finishedAt: min(-5), provider: "claude" }, // 구 잡 — 실제 공급자
    ]).returning();
    expect(rows.map((r) => toRunView(r).provider)).toEqual([null, "codex", "claude"]);
  });
});

describe("daemon — 틱(heartbeat)과 마지막 작업(job_runs)을 따로(브리프 B1)", () => {
  it("heartbeat 행이 있으면 tickAt·startedAt을 ISO로 · 잠금이 있는데 틱이 문턱을 넘게 멎었으면 tickStale", async () => {
    const db = await createTestDb();
    await markDaemonStart(db, min(-120));
    await markDaemonTick(db, new Date(NOW.getTime() - 12_000));
    await lock(db);
    expect((await load(db)).daemon).toMatchObject({
      alive: true, lockHeld: true, startedAt: min(-120).toISOString(),
      tickAt: new Date(NOW.getTime() - 12_000).toISOString(), tickStale: false,
    });
    // 맥박은 뒤로 돌지 않으므로(greatest) 기동부터 다시 적고 문턱 직후의 틱 하나만 남긴다
    await markDaemonStart(db, min(-120));
    await markDaemonTick(db, new Date(NOW.getTime() - TICK_STALE_MS - 1));
    expect((await load(db)).daemon.tickStale).toBe(true);
    await unlock(db);
    // 잠금이 없으면 지연이 아니라 정지 — 틱 시각은 그대로 "마지막 틱"으로 보인다
    expect((await load(db)).daemon).toMatchObject({ alive: false, tickStale: false, tickAt: new Date(NOW.getTime() - TICK_STALE_MS - 1).toISOString() });
  });

  it("lastWork: 닫힌 행은 그 행의 status · 좌초 행(데몬 없음 + 열린 행)은 '중단'(다음 기동이 aborted로 닫는다) · 구 잡 행은 jobLabelOf", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values({ job: "curate", startedAt: min(-130), finishedAt: min(-120), status: "failed", summary: { error: "boom" } });
    expect((await load(db)).daemon.lastWork).toEqual({
      at: min(-120).toISOString(), job: "curate", label: JOB_META.curate.label, status: "failed",
    });
    await db.insert(jobRuns).values({ job: "curate", startedAt: min(-30), status: "ok" }); // 열린 회차 행 — 데몬 없음
    expect((await load(db)).daemon.lastWork).toEqual({
      at: min(-30).toISOString(), job: "curate", label: JOB_META.curate.label, status: "aborted",
    });
    const legacy = await createTestDb();
    await legacy.insert(jobRuns).values({ job: "notes", startedAt: min(-10), finishedAt: min(-9), status: "partial" });
    expect((await load(legacy)).daemon.lastWork).toMatchObject({ job: "notes", label: jobLabelOf("notes"), status: "partial" });
  });

  // 2026-10-25 후속 5 — 정지면 "왜": 맥박 행의 정지 기록(0073)과 로그 마지막 줄. 가동 중이거나 맥박 행이 없으면 싣지 않는다.
  it("stop: 정지 ∧ 맥박 행 → 정지 시각·사유(없으면 null = 급정지)·로그 꼬리 · 가동 중이면 없다", async () => {
    const db = await createTestDb();
    expect((await load(db)).daemon.stop).toBeUndefined(); // 맥박 행 없음
    await markDaemonStart(db, min(-60));
    const crashed = (await load(db)).daemon.stop;
    expect(crashed).toMatchObject({ at: null, reason: null });
    expect(crashed!.lastLog === null || typeof crashed!.lastLog === "string").toBe(true); // 실 logs/notes-run.log(읽기만) — 없으면 null
    await markDaemonStop(db, min(-59), "SIGTERM — 진행 중 단위를 마치고 종료");
    expect((await load(db)).daemon.stop).toMatchObject({ at: min(-59).toISOString(), reason: "SIGTERM — 진행 중 단위를 마치고 종료" });
    await lock(db);
    expect((await load(db)).daemon.stop).toBeUndefined();
    await unlock(db);
  });

  it("loadDaemonView = loadJobsState.daemon — 띠가 부르는 한 벌(다른 화면도 이 함수를 부른다)", async () => {
    const db = await createTestDb();
    await markDaemonStart(db, min(-60));
    await db.insert(jobRuns).values({ job: "cwc", startedAt: min(-20), finishedAt: min(-19), status: "ok" });
    expect(await loadDaemonView(db, NOW)).toEqual((await load(db)).daemon);
  });
});

// ─── 호출 종류 줄 재료(호출 종류 설계 §6 · §7.2 · §7.3) ──────────────────────────────

const LISTED = (slug: string, effort: string) => ({ slug, visibility: "list", description: "Fast model.", default_reasoning_level: effort });
const KIND_CACHE = parseCodexModelsCache({
  fetched_at: "2026-12-05T15:56:33Z",
  models: [LISTED("gpt-6.2-astra", "low"), LISTED("gpt-6.2-sol", "low"), LISTED("gpt-6.1-terra", "low"), LISTED("gpt-6-luna", "medium")],
})!;
const kindDeps: LoadJobsStateDeps = { readCodexModelsCache: () => KIND_CACHE, readClaudeDefaults: () => ({ model: "opus[1m]", effort: "high" }) };
const tally = (over: Partial<KindTally>): KindTally => ({ ...emptyKindTally(), ...over });
const kindRun = (startedAt: Date, kinds: Record<string, KindTally> | undefined) =>
  ({ job: "verify.author" as const, startedAt, finishedAt: new Date(startedAt.getTime() + 60_000), status: "ok" as const, summary: kinds ? { kinds } : {} });

describe("호출 종류 줄 재료 — 지난 7일 기록", () => {
  it("지난 7일만 합한다 · 기록 시작 날짜는 kinds가 있는 가장 이른 행(나이 무관) — kinds 없는 행은 어느 쪽에도 안 든다", async () => {
    const db = await createTestDb();
    const eightDaysAgo = new Date(NOW.getTime() - 8 * DAY);
    await db.insert(jobRuns).values([
      kindRun(new Date(NOW.getTime() - 30 * DAY), undefined), // 칸이 생기기 전 행 — since에 들지 않는다
      kindRun(eightDaysAgo, { "author-identity": tally({ calls: 5, units: 5 }) }),
      kindRun(new Date(NOW.getTime() - 2 * DAY), { "author-identity": tally({ calls: 2, units: 2, byModel: { "codex:gpt-6.1-terra": 2 } }) }),
      kindRun(new Date(NOW.getTime() - 1 * DAY), { "author-identity": tally({ calls: 1, units: 1, byModel: { "claude:opus": 1 }, unreadable: 1, tokens: { input: 10, cached: 0, cacheWrite: 0, output: 3, reasoning: 0 } }) }),
      kindRun(new Date(NOW.getTime() - 1 * DAY), undefined),
    ]);
    const w = await loadKindWeek(db, NOW);
    expect(w.byKind["author-identity"]!.calls).toBe(3);
    expect(w.byKind["author-identity"]!.byModel).toEqual({ "codex:gpt-6.1-terra": 2, "claude:opus": 1 });
    expect(w.byKind["author-identity"]!.unreadable).toBe(1);
    expect(w.byKind["author-identity"]!.tokens.input).toBe(10);
    expect(w.byKind["author-affiliation"]).toBeUndefined();
    expect(w.since).toEqual(eightDaysAgo);
  });

  it("기록 시작 날은 한 번 찾으면 프로세스가 기억한다(그 뒤 새로 읽지 않는다) · 못 찾았으면 기억하지 않는다", async () => {
    const db = await createTestDb();
    expect((await loadKindWeek(db, NOW)).since).toBeNull(); // 없음은 기억하지 않는다
    const at = new Date(NOW.getTime() - 2 * DAY);
    await db.insert(jobRuns).values(kindRun(at, { "author-identity": tally({ calls: 1, units: 1 }) }));
    expect((await loadKindWeek(db, NOW)).since).toEqual(at); // 그 사이 생긴 기록을 찾는다
    await db.delete(jobRuns);
    expect((await loadKindWeek(db, NOW)).since).toEqual(at); // 찾은 뒤에는 job_runs를 다시 훑지 않는다
  });

  it("kinds가 있는 행이 하나도 없으면 since null · 종류 칸 없음", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values(kindRun(new Date(NOW.getTime() - DAY), undefined));
    expect(await loadKindWeek(db, NOW)).toEqual({ since: null, byKind: {} });
  });

  it("저자 검증 줄은 종류 둘 — 운영 추천값과 출처 · 추천일 때만 근거", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "codex", fallbackProvider: "claude" }); // 운영의 주 공급자 — 시험 DB의 기본 전역 칸은 claude
    const s = await load(db, kindDeps);
    const row = job(s, "verify.author");
    expect(row.kinds.map((k) => k.id)).toEqual(["author-identity", "author-affiliation"]);
    expect(row.kinds[0].primaryText).toBe("gpt-6.1-terra · low(추천 2026-12-05)");
    expect(row.kinds[0].primaryChip).toBe("terra · low");
    expect(row.kinds[0].fallbackText).toBe("opus · high(추천 2026-12-05)");
    expect(row.kinds[0].source).toBe("recommended");
    expect(row.kinds[0].why).toBe("신원 12명 중 11명이 운영과 같음 · 한 번 사용량 전의 약 1/5");
    expect(row.kinds[0]).toMatchObject({ label: CALL_KINDS["author-identity"].label, does: CALL_KINDS["author-identity"].does, webSearch: "always" });
    expect(job(s, "note").kinds.map((k) => k.id)).toEqual(["note", "suggest"]);
    expect(s.comparedAt).toBe("2026-12-05");
    expect(s.modelListFetchedAt).toBe("2026-12-05T15:56:33Z");
    expect(s.modelListRead).toBe(true);
    expect(s.defaults).toEqual({ codex: "gpt-6.2-astra · low", claude: "opus[1m] · high", agy: "gemini-4-neon · medium" });
    expect(s.kindsSince).toBeNull();
  });

  it("종류 칸 고치기는 집 잡의 종류가 둘 이상일 때만(editable) — 정리 노트 잡이 부르는 연결 제안은 집이 연결 제안 잡(종류 하나)이라 아니다(설계 §5)", async () => {
    const db = await createTestDb();
    const s = await load(db, kindDeps);
    expect(job(s, "verify.author").kinds.map((k) => k.editable)).toEqual([true, true]);
    const [note, suggest] = job(s, "note").kinds;
    expect([note.editable, suggest.editable]).toEqual([true, false]);
    expect(job(s, "suggest").kinds.map((k) => k.editable)).toEqual([false]);
    expect(job(s, "curate").kinds.map((k) => k.editable)).toEqual([false]);
    expect([note.homeLabel, suggest.homeLabel]).toEqual(["정리 노트", "연결 제안"]);
  });

  it("집 잡 칸에서 온 출처 낱말은 집 잡 이름을 말한다 — 정리 노트 줄 밑의 연결 제안 종류도 '이 잡'이 아니다", async () => {
    const db = await createTestDb();
    await saveJobPolicy(db, "suggest", { provider: "codex", model: "gpt-6.2-sol", effort: "low" });
    const s = await load(db, kindDeps);
    const underNote = job(s, "note").kinds[1];
    expect(underNote.id).toBe("suggest");
    expect(underNote.source).toBe("job");
    expect(underNote.primaryText).toBe("gpt-6.2-sol · low(연결 제안 잡에 따로 둠)");
    expect(job(s, "suggest").kinds[0].primaryText).toBe(underNote.primaryText); // 어느 줄 밑에서 그려도 같은 글
  });

  it("사람이 종류에 따로 둔 칸이면 출처가 바뀌고 why는 null", async () => {
    const db = await createTestDb();
    await saveKindPolicy(db, "author-identity", { provider: "codex", model: "gpt-6.2-sol", effort: "medium" });
    const k = job(await load(db, kindDeps), "verify.author").kinds[0];
    expect(k.source).toBe("kind");
    expect(k.primaryText).toBe("gpt-6.2-sol · medium(이 종류에 따로 둠)");
    expect(k.why).toBeNull();
  });

  it("종류 줄은 저장 칸을 그대로 싣는다(raw — 행이 없으면 전부 null) · 물려받는 공급자는 이 칸을 비웠을 때의 주 공급자(집 잡 칸 → 전역)", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "codex", fallbackProvider: "claude" });
    await saveJobPolicy(db, "verify.author", { provider: "claude", model: null, effort: null });
    const at = new Date("2026-12-06T01:02:03Z");
    await db.insert(llmKindPolicy).values({
      kindId: "author-identity", provider: "codex", model: "gpt-6.2-sol", effort: null,
      fallbackProvider: "claude", fallbackModel: null, fallbackEffort: "high", updatedAt: at,
    });
    const s = await load(db, kindDeps);
    const [identity, affiliation] = job(s, "verify.author").kinds;
    expect(identity.raw).toEqual({
      provider: "codex", model: "gpt-6.2-sol", effort: null,
      fallbackProvider: "claude", fallbackModel: null, fallbackEffort: "high", updatedAt: at.toISOString(),
    });
    expect(affiliation.raw).toEqual({
      provider: null, model: null, effort: null, fallbackProvider: null, fallbackModel: null, fallbackEffort: null, updatedAt: null,
    });
    expect(identity.inheritedProvider).toBe("claude"); // 이 종류 칸을 비우면 집 잡(저자 검증) 칸의 claude
    expect(job(s, "verify.author").inheritedProvider).toBe("codex"); // 잡 칸을 비우면 전역
    expect(job(s, "note").kinds[0].inheritedProvider).toBe("codex");
  });

  // 설계 §13.3 — 종류 칸을 비우면 따르는 공급자는 집 잡 칸 → 추천 주 공급자 → 전역이다. agy 종류는 잡 단위 공급자(codex)가 아니라 agy에서 출발한다(이 설치본에 agy가 있을 때만).
  it("종류 칸 편집의 출발 공급자 — agy 종류는 추천 주 공급자(agy) · agy가 없는 설치본은 전역", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "codex", fallbackProvider: "claude" });
    const withAgy = await load(db, { ...kindDeps, recommendations: RECOMMENDATIONS });
    expect(job(withAgy, "verify.venue").kinds.map((k) => k.inheritedProvider)).toEqual(["agy", "agy"]);
    expect(job(withAgy, "verify.institution").kinds.map((k) => [k.id, k.inheritedProvider])).toEqual([["institution-promote", "agy"], ["institution-profile", "codex"]]);
    const noAgy = await load(db, { ...kindDeps, recommendations: installedRecommendations(new Set(["claude", "codex"])) });
    expect(job(noAgy, "verify.venue").kinds.map((k) => k.inheritedProvider)).toEqual(["codex", "codex"]);
  });

  // 2026-12-09 독립 검토 — 종류가 그 잡에만 사는 잡(인용 쌍 · 벤치마크 · 첫 쪽 · 다른 접근 · 실린 곳/해)은 잡 줄의 "다르게"가 종류의 칸을 고친다.
  // 그 줄의 출발값이 잡 단위 공급자(전역 codex · 폴백 claude)면 "다르게"·"따로"를 켜고 그대로 저장하는 순간 agy → codex · codex → claude로 바뀐다.
  it("잡 줄 편집의 출발 공급자 — 그 잡을 집으로 둔 종류가 모두 같은 공급자면 그것(agy · 폴백 codex) · 갈리면 잡 단위 값", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "codex", fallbackProvider: "claude" });
    const s = await load(db, { ...kindDeps, recommendations: RECOMMENDATIONS });
    for (const id of ["verify.citation", "verify.benchmark", "affiliations", "recommend", "verify.venue"] as const) {
      expect([job(s, id).inheritedProvider, job(s, id).fallbackProvider], id).toEqual(["agy", "codex"]);
    }
    // 집으로 둔 종류가 갈리는 잡(기관 검증 — 표기 묶기는 agy · 기관 프로필은 codex)과 agy를 안 쓰는 잡은 잡 단위 값 그대로
    expect([job(s, "verify.institution").inheritedProvider, job(s, "verify.institution").fallbackProvider]).toEqual(["codex", "claude"]);
    expect([job(s, "note").inheritedProvider, job(s, "note").fallbackProvider]).toEqual(["codex", "claude"]);
    // agy가 없는 설치본은 추천을 건너뛰어 전역과 같다
    const noAgy = await load(db, { ...kindDeps, recommendations: installedRecommendations(new Set(["claude", "codex"])) });
    expect([job(noAgy, "verify.citation").inheritedProvider, job(noAgy, "verify.citation").fallbackProvider]).toEqual(["codex", "claude"]);
  });

  it("7일 동안 부르지 않은 종류는 week null — 0을 지어내지 않는다 · 부른 종류는 칸 그대로 + 답한 모델 비율(많은 순 · 동률은 이름순)", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values(kindRun(new Date(NOW.getTime() - DAY), {
      "author-identity": tally({ calls: 4, units: 4, byModel: { "codex:gpt-6.1-terra": 1, "claude:opus": 1, "codex:gpt-6.2-sol": 2 } }),
    }));
    const s = await load(db, kindDeps);
    const kinds = job(s, "verify.author").kinds;
    expect(kinds.find((k) => k.id === "author-affiliation")!.week).toBeNull();
    expect(kinds.find((k) => k.id === "author-affiliation")!.byModelShare).toEqual([]);
    const id = kinds.find((k) => k.id === "author-identity")!;
    expect(id.week!.calls).toBe(4);
    expect(id.byModelShare).toEqual([
      { label: "codex:gpt-6.2-sol", share: 0.5 }, { label: "claude:opus", share: 0.25 }, { label: "codex:gpt-6.1-terra", share: 0.25 },
    ]);
    expect(s.kindsSince).toBe(new Date(NOW.getTime() - DAY).toISOString());
  });

  it("종류가 없는 잡(수확 잡)은 kinds 빈 목록", async () => {
    const db = await createTestDb();
    expect(job(await load(db, kindDeps), "s2").kinds).toEqual([]);
  });

  it("알림: 7일 동안 답한 모델 id가 비교 때와 다르면 그 종류에 붙고, 알림이 있는 종류 수를 센다 · 모델 목록이 없으면 새 모델 알림 없음", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values(kindRun(new Date(NOW.getTime() - DAY), {
      "author-identity": tally({ calls: 1, units: 1, answeredIds: { "claude-opus-5-6": 1 } }),
    }));
    // 주 공급자를 claude로 — 추천표의 opus(비교 때 claude-opus-5-5)가 주 칸이 된다
    await saveLlmPolicy(db, { provider: "claude" });
    const s = await load(db, { readCodexModelsCache: () => null, readClaudeDefaults: () => null });
    const k = job(s, "verify.author").kinds[0];
    expect(k.alerts.map((a) => a.type)).toEqual(["alias-moved"]);
    expect(job(s, "verify.author").kinds[1].alerts).toEqual([]);
    expect(s.alertsKinds).toBe(1);
    expect(s.modelListFetchedAt).toBeNull();
    expect(s.modelListRead).toBe(false); // 목록 파일을 못 읽음 — fetched_at이 없는 목록(읽음 · 날짜 모름)과 다르다
    expect(s.defaults.claude).toBe("알 수 없음");
  });
});
