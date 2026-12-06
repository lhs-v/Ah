/**
 * 잡 러너 데몬 — dev 서버 없이 tsx로 직접 실행하는 **상주 프로세스 하나**(실행 구조 리뉴얼 §3).
 * 잡 레지스트리(src/jobs/registry.ts)의 잡 전부(`JOB_IDS` — LLM 그룹 + 수확 그룹, 수확 그룹에 LLM 없는 spotlight 포함 · judge는 2026-09-24 은퇴)를 라운드로빈으로 한 단위씩 돌린다.
 *
 * 실행 모드(인자는 이 넷뿐 — parseRunnerArgs가 그 밖을 거부한다. 예산·모델·공급자·창은 /status/jobs 정책):
 *   `npm run notes:run`                        = 데몬.
 *   `npm run notes:run -- --once`              = 돌 수 있는 잡이 없을 때까지 1패스 돌고 종료(창·주기·상한 준수).
 *   `npm run notes:run -- --job <id>`          = 그 잡만 도는 데몬(디버깅).
 *   `npm run notes:run -- --once --job <id>`   = 그 잡의 첫 1단위/1회차는 수동(창·주기·상한 무시 — 정지
 *                                                공급자만 존중), 이어서 조건대로 소진한 뒤 종료.
 *
 * 뼈대(유지 — 인박스 여정 §7):
 *   1. 잠금  `pg_try_advisory_lock(NOTE_RUNNER_LOCK_KEY)`를 reserve()로 쥔 **전용 연결**에서. 세션에 붙는
 *            잠금이라 프로세스가 죽으면 커널이 푼다. 실패하면 살아 있는 데몬을 깨우고 끝난다(`tick`,
 *            `--once --job`이면 수동 요청 표지 + `run:<id>` — 수동 실행이 데몬을 깨우는 손잡이다).
 *   2. 복구  job_runs의 미완 행을 aborted로 종결(좌초 회차 — 회차 잡 백오프의 재료가 된다).
 *   3. 대기  `LISTEN note_runner`(paper_ready:<id>·run:<jobId>·resume:<provider>·tick) + 30초 안전망
 *            (NOTIFY 유실 대비 + 잠금 건강 확인 → 상실이면 exit 1 + 맥박 daemon_heartbeat.tick_at — 화면의 "틱")
 *            + 60분 틱. 맥박은 기동 때 한 번(started_at — 실패하면 다음 안전망 틱이 대신 찍는다)과 안전망마다 찍고,
 *            안전망은 기동 만회 판정보다 먼저 건다(긴 첫 판 동안에도 맥박이 멎지 않게). `--once`는 데몬이 아니라
 *            찍지 않는다 — 알려진 한계: 데몬 없이 `--once`가 잠금을 쥔 동안 화면은 "가동"에 옛 맥박을 보고
 *            "틱 지연"이라 말한다(드문 운영 경로라 구분 칸을 두지 않았다 — heartbeat.ts tickStale 도크).
 *   SIGINT/SIGTERM은 진행 중 단위를 마치고 멈춘다(두 번째 신호는 즉시 종료). stdout은 run-hidden.vbs가
 *   logs/notes-run.log로 남긴다(창 숨김 실행).
 *   종료 기록(2026-10-25 후속 5 — 10-25 16:29 데몬이 0xC0000409로 죽었는데 로그에 아무 말이 없었다): exit·잡히지 않은 예외·처리 안 된
 *   거부에서 `[note-run <ISO>] 데몬 종료 — 코드 n · 사유 …` 한 줄을 **동기로**(fs.writeSync(1)) 쓰고, 데몬이면 맥박 행에 정지 시각·사유
 *   (0073 stopped_at·stop_reason)를 best-effort로(시간 상한 STOP_WRITE_TIMEOUT_MS) 남긴다. 네이티브 크래시는 JS가 손쓸 틈이 없다 —
 *   그때 사유 칸이 비어 있다는 것 자체가 "급정지"라는 신호다(화면 "기록 없음(급정지)").
 *
 * 본체(교체 — §3): 깨어날 때마다 걸음(runLoopStep, src/jobs/loop.ts)을 반복한다 — 입력 조립
 * (buildSchedulerInput: 정책·이력·hasWork·링·정지·일일 총량) → pickNextJob(순수) → 행 열기(run-record: 한
 * 단위 잡은 60분 버킷 행, 회차 잡은 회차 행 — 실행 동안 finished_at null = 진행 중) → 실행(runOne 1단위 |
 * runRound 1회차) → 행 닫기 → 한도면 그 공급자 정지 → 다시 입력 조립. 고를 잡이 없으면 대기. 한 번에 한 단위만 돌고 재판정하는 이유: 종전 판정은
 * 노트 백로그가 있는 동안 틱을 노트가 가져가 배치·큐레이션이 굶었다(§1 실측). 판정·기록·집행은 전부
 * 테스트가 닿는 src/jobs/*에 있고 이 파일은 연결·타이머·프로세스 신호만 쥔다(import하면 main()이 도는
 * 파일이라 테스트가 못 닿는다).
 *
 * LLM 호출은 프로세스당 하나의 createLlmCaller(src/jobs/llm-call.ts)다 — 명령 1회 실행(execCommand)은
 * src/jobs/llm-exec.ts(웹 질문·해설과 공용 — 2026-09-24 LLM 스택 통합). 한 걸음의 호출은 호출 종류로 부른다(src/jobs/kind-caller.ts —
 * 종류마다 그 종류의 정책으로 이 호출기를 잇는다). 기동 만회(꺼져 있던 동안 도래한 주기
 * 잡·밀린 배치·백로그)는 별도 코드가 없다: 기동 직후 첫 판정이 자연히 그것들을 고른다.
 */
import fs from "node:fs";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import { NOTE_RUNNER_LOCK_KEY, NOTE_RUNNER_CHANNEL, NOTE_RUNNER_SAFETY_POLL_MS } from "@/db/schema";
import type { Db } from "@/db/client";
// 세션 tz 고정(I-2) — 이 프로세스가 쓰는 시각이 웹 풀과 같은 뜻이어야 한다(pg-options.ts 도크).
import { PG_CONNECTION } from "@/db/pg-options";
import { formatRunError, abortUnfinishedRuns } from "@/ops/job-runs";
import { embed } from "@/embeddings/model";
import { notifyNoteRunner } from "@/notes/notify";
import { runDaemonStartup } from "@/notes/daemon-startup";
import { CLAUDE_CALL_TIMEOUT_MS } from "@/notes/llm-provider";
import { execCommand, processRunEnv } from "@/jobs/llm-exec";
import { JOB_IDS, type JobId } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import { JOB_REGISTRY } from "@/jobs/registry";
import type { JobCtx } from "@/jobs/runners/types";
import { createLlmCaller, type LlmCaller } from "@/jobs/llm-call";
import { createKindCallLlm, routedCallPolicies } from "@/jobs/kind-caller";
import { loadLlmPolicy, loadJobPolicies, loadCallPolicies, pauseProvider, requestManual } from "@/jobs/policy";
import { pickNextJob, routeProvider } from "@/jobs/scheduler";
import { parseSignal, formatSignal } from "@/jobs/signals";
import { lockHealth, makeSafetyTick, startSafetyPoll, type SafetyPoll } from "@/jobs/daemon-guards";
import { createTickBeat, daemonStopLine, markDaemonStart, markDaemonStop, markDaemonTick } from "@/jobs/heartbeat";
import {
  createDaemonMemory, buildSchedulerInput, consumeManual, noteStep, seedDailyCounter, pausedProviders, isRoundJob, rateRemainingOf,
  JOB_TICK_MS,
} from "@/jobs/state";
import { openRound, closeRound, recordUnitStart, recordUnitEnd } from "@/jobs/run-record";
import { takeNotedUnitFailures, undoUnitFailure } from "@/jobs/runners/cooldown";
import {
  drainSteps, executeJob, routedPolicy, parseRunnerArgs, createLimitObserver, createProviderBreaker, PUMP_STEP_CAP, ONCE_STEP_CAP,
  type LoopDeps,
} from "@/jobs/loop";

function log(msg: string) { console.log(`[note-run ${new Date().toISOString()}] ${msg}`); }

// 명령 1회 실행(execCommand)·codex 실행 파일 탐색·실행 환경(processRunEnv)은 src/jobs/llm-exec.ts 한 벌 —
// 웹 질문·해설(src/qa/llm.ts)과 같은 구현을 쓴다(2026-09-24 LLM 스택 통합).

// ── 데몬 상태(프로세스 한 벌) ────────────────────────────────────────────────
let running = false;                    // 직렬 보장 — 걸음은 한 번에 하나
let stopping = false;                   // SIGINT/SIGTERM
let idleResolve: (() => void) | null = null;
/** 판정 입력의 메모리 몫 — 시간당 링·일일 카운터·받은 신호·수동 요청(state.ts DaemonMemory). */
const mem = createDaemonMemory();
/** 호출기 onLimit 관찰 통(loop.ts LimitObserver — 최종 리뷰 m1). 걸음이 꺼내 StepOutcome.limit으로 승격한다. */
const limitSeen = createLimitObserver();
/** 호출기 onResult 관찰 통 + 공급자별 연속 실패 기억(loop.ts ProviderBreaker) — 한도가 아닌 공급자 고장의 회로 차단. */
const breaker = createProviderBreaker();

// ── 종료 기록(2026-10-25 후속 5) ────────────────────────────────────────────
/** 이 프로세스가 끝나는 사유 — 처음 알게 된 쪽이 정한다(예외·신호·잠금 상실). exit 처리기가 이 값으로 마지막 줄을 쓴다. */
let stopReason: string | null = null;
/** 맥박 행에 정지를 적는 손잡이 — 데몬이 기동 기록(heartbeat.start)을 마친 뒤에만 선다(--once·잠금 실패는 맥박 행의 주인이 아니다). 한 번만 쓴다. */
let recordStop: ((reason: string) => Promise<void>) | null = null;
/** 정지 기록 쓰기의 시간 상한 — 죽어 가는 프로세스가 DB를 기다리며 매달리지 않게. */
const STOP_WRITE_TIMEOUT_MS = 3000;
let dying = false;

/** 동기 한 줄 — 비동기 console.log는 곧 끝나는 프로세스에서 파일에 닿지 못할 수 있다. stdout이 닫혔으면 할 수 없다. */
function logSync(text: string): void {
  try { fs.writeSync(1, text.endsWith("\n") ? text : `${text}\n`); } catch { /* 무시 */ }
}

/** 맥박 행에 정지 시각·사유를 best-effort로(한 번, 시간 상한) — 실패·시간 초과는 삼킨다(끝나는 길이라 할 일이 없다). */
async function noteStop(reason: string): Promise<void> {
  const rec = recordStop;
  recordStop = null;
  if (!rec) return;
  await Promise.race([
    rec(reason).catch(() => { /* 무시 — 화면은 사유 없는 정지(급정지)로 보인다 */ }),
    new Promise<void>((r) => { setTimeout(r, STOP_WRITE_TIMEOUT_MS).unref(); }),
  ]);
}

/** 잡히지 않은 예외·처리 안 된 거부 — 스택을 동기로 남기고, 정지를 적고(시도), 종료 코드 1로 끝낸다(Node 기본 동작과 같은 결말 —
 *  처리기를 달면 Node가 스스로 끝내지 않으므로 직접 끝낸다. 예외 뒤의 상태는 믿을 수 없다). */
async function fatal(kind: string, e: unknown): Promise<void> {
  if (dying) return; // 정지 기록 중 또 터진 예외 — 이미 끝내는 중이다
  dying = true;
  stopping = true; // 끝나는 동안 새 걸음을 열지 않는다
  stopReason = `${kind} — ${formatRunError(e)}`;
  logSync(`[note-run ${new Date().toISOString()}] ${kind}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  await noteStop(stopReason);
  process.exitCode = 1;
  process.exit();
}

/** 프로세스 처리기 — main 첫머리에서 건다(데몬·--once 공용). exit 처리기는 동기만 된다: 마지막 한 줄만 쓴다. */
function installExitLogging(): void {
  process.on("uncaughtException", (e) => { void fatal("잡히지 않은 예외", e); });
  process.on("unhandledRejection", (e) => { void fatal("처리 안 된 거부", e); });
  process.on("exit", (code) => {
    logSync(daemonStopLine(new Date(), code, stopReason ?? (code === 0 ? "정상 종료" : "사유 미상")));
  });
}

/**
 * 프로세스당 LLM 호출기 하나(Task 5 · 판정 R6). 명령 1회 실행은 llm-exec.ts execCommand(OS 결합)를 넘긴다.
 * onLimit: 폴백이 답해 호출이 **성공해도** 주 공급자의 한도는 여기로 온다 — 정지를 걸어 두지 않으면 다음
 * 단위가 막힌 주 공급자를 또 먼저 두드린다. 콜백은 동기라 여기서는 **적기만** 하고(limitSeen), 정지 저장은
 * 걸음(loop.ts runLoopStep)이 행을 닫은 뒤 기다려서 건다 — 다음 걸음의 입력 조립 전에 DB에 있다(종전의 흘려보낸
 * 저장은 그 순서를 보장하지 못했다). resetAt null = "지금+1h 탐침"(판정 R2).
 */
function makeCaller(): LlmCaller {
  return createLlmCaller({
    exec: execCommand,
    run: processRunEnv(),
    log,
    onLimit: (e) => {
      log(`한도 관찰 — ${e.provider}${e.resetAt ? ` · 재설정 ${e.resetAt.toISOString()}` : " · 재설정 미상(1시간 뒤 탐침)"}`);
      limitSeen.note({ provider: e.provider, resetAt: e.resetAt });
    },
    // 적기만 한다 — 판정·정지는 걸음(runLoopStep)이 행을 닫은 뒤에 한다(onLimit과 같은 순서 규율).
    onResult: (provider, ok) => { breaker.note({ provider, ok }); },
  });
}

/** 걸음 하나의 배선 — 판정·기록·집행은 전부 src/jobs/*에 있고 여기는 DB·호출기·프로세스 상태를 닫아 넘길 뿐이다. */
function loopDeps(db: Db, caller: LlmCaller, only: JobId | null): LoopDeps {
  return {
    now: () => new Date(),
    buildInput: () => buildSchedulerInput(db, mem, { only, log, registry: JOB_REGISTRY }),
    pick: pickNextJob,
    roundJob: (jobId) => isRoundJob(JOB_REGISTRY[jobId]),
    consumeManual: (jobId) => consumeManual(db, mem, jobId),
    openRound: (jobId) => openRound(db, jobId),
    recordUnitStart: (jobId) => recordUnitStart(db, jobId),
    run: async (jobId, manual) => {
      // 정책은 실행 직전에 다시 읽는다 — 판정과 실행 사이에 사람이 공급자·모델을 바꿨으면 새 값으로 돈다
      // (1단위 = 1스냅샷: 한 논문의 note·suggest가 같은 칸으로 만들어진다 — 종전 §7.7 규율).
      // 전역 행 1회 → 잡 정책 해석(최종 리뷰 m4 — 라우팅의 정지 칸과 유효 정책이 같은 스냅샷) → 호출 종류 정책(같은 전역 행).
      const llm = await loadLlmPolicy(db);
      const policies = await loadJobPolicies(db, llm);
      const kindPolicies = await loadCallPolicies(db, llm);
      const base = policies[jobId];
      // 주 공급자가 정지면 폴백 쪽 전역 칸으로 바꿔 탄다(판정 R11) — 정지 공급자를 매 단위 두드리지 않게.
      // 주가 살아 있어도 폴백 공급자가 정지면 폴백을 닫는다(최종 리뷰 M1 — 규칙은 routedPolicy 한 벌).
      // 이 잡 단위 라우팅은 스케줄러 판정(돌 수 있나)과 ctx.policy의 몫이고, 호출은 아래 종류 단위 라우팅(createKindCallLlm)이 같은 정지(paused)·같은 시각(at)으로 따로 건다.
      const at = new Date();
      const paused = { claude: llm.pausedClaudeUntil, codex: llm.pausedCodexUntil };
      const policy = JOB_META[jobId].usesProvider
        ? routedPolicy(base, llm, routeProvider(base, paused, at), at)
        : base;
      // 호출 수는 러너가 결과 counters에 싣는다(Task 4 trackLlm — R35) — 여기서 호출기를 감싸 따로 세지 않는다.
      // 호출은 종류로 부른다(호출 종류 설계 §3): 러너가 호출마다 종류를 말하면 그 종류의 유효 정책(종류 칸 → 집 잡 칸 → 추천표 → 전역 칸 · 폴백 묶음 · 큰 모델로 다시)으로 forPolicy가 닫힌다.
      // callPolicies = 같은 정지를 건 종류별 정책(러너의 canEscalate(kind)가 읽는다).
      const ctx: JobCtx = {
        db, policy, llm, embed, log, manual,
        rateRemaining: rateRemainingOf(mem, jobId, policy.perHour, at), // 배치 회차 크기 상한(최종 리뷰 m2)
        callLlm: createKindCallLlm(kindPolicies, caller, paused, at),
        callPolicies: routedCallPolicies(kindPolicies, paused, at),
        shouldStop: () => stopping,
      };
      limitSeen.take(); // 걸음 밖에서 쌓인 관찰은 이 걸음의 것이 아니다(호출은 걸음 안에서만 난다 — 방어)
      breaker.take();
      takeNotedUnitFailures(); // 같은 방어 — 단위 실패 +1 기록(B2)도 이 걸음의 것만 싣는다
      return executeJob(JOB_REGISTRY[jobId], ctx, limitSeen.take, breaker.take, takeNotedUnitFailures);
    },
    recordUnitEnd: async (open, u, extra) => { await recordUnitEnd(db, open, u, extra); },
    closeRound: (runId, r, extra) => closeRound(db, runId, r, extra),
    afterStep: (jobId, step, now) => noteStep(mem, jobId, step, now),
    pause: async (provider, until) => { await pauseProvider(db, provider, until); },
    breaker,
    // 회로가 걸린 걸음 — 그 공급자 고장 구간의 단위 실패 +1을 되돌린다(B2, 판정은 loop.ts advanceProviderStreaks).
    undoUnitFailures: async (items) => { for (const u of items) await undoUnitFailure(db, u.job, u.unitId, log); },
    log,
  };
}

/**
 * 처리 루프 — 직렬. 진행 중이면 신호만 mem.signals에 쌓이고 즉시 돌아가며(running), 진행 중인 판이 다음
 * 걸음의 입력으로 그 신호를 가져간다. 판이 idle로 끝난 **바로 그 사이**에 온 신호는 finally가 한 판 더 연다
 * (안 그러면 30초 안전망까지 기다린다 — 수동 요청은 표지가 남아 어차피 잡히지만 늦다).
 */
async function pump(db: Db, caller: LlmCaller, only: JobId | null): Promise<void> {
  if (running) return;
  running = true;
  try {
    const r = await drainSteps(loopDeps(db, caller, only), { cap: PUMP_STEP_CAP, shouldStop: () => stopping });
    if (r.reason === "cap") {
      log(`한 판 ${r.steps}걸음 — 다음 안전망(${NOTE_RUNNER_SAFETY_POLL_MS / 1000}초)이 잇는다(한 판이 루프를 붙잡지 않게)`);
    }
  } catch (e) {
    // 루프를 죽이지 않는다 — 30초 안전망이 다음 판정을 다시 부른다(DB 일시 장애가 데몬을 끝내면
    // 스케줄러 재시작에 기대게 되고, 그 사이 백로그가 쌓인다). 열린 회차 행은 다음 기동이 aborted로 닫는다.
    log(`루프 오류(대기로 복귀): ${formatRunError(e)}`);
  } finally {
    running = false;
    if (stopping && idleResolve) { idleResolve(); idleResolve = null; }
    else if (!stopping && mem.signals.length > 0) void pump(db, caller, only);
  }
}

/** SIGINT/SIGTERM — 진행 중 단위를 마치고 멈춘다. 두 번째 신호는 즉시 종료(데몬·--once 공용). */
function installStopHandlers(): void {
  let stopRequests = 0;
  const onStop = (name: string) => {
    stopRequests++;
    if (stopRequests >= 2) {
      // 즉시 종료 — 정지 기록을 기다리지 않는다(사람이 "지금"을 두 번 말했다). exit 처리기가 사유 줄을 쓴다.
      stopReason = `${name} 재수신 — 즉시 종료`;
      logSync(`[note-run ${new Date().toISOString()}] ${name} 재수신 — 즉시 종료(진행 중 호출은 버린다)`);
      process.exit(130);
    }
    stopping = true;
    stopReason ??= `${name} — 진행 중 단위를 마치고 종료`;
    log(`${name} — 진행 중 호출을 마치고 종료한다(최대 ${CLAUDE_CALL_TIMEOUT_MS / 60_000}분. 다시 누르면 즉시)`);
    if (!running && idleResolve) { idleResolve(); idleResolve = null; }
  };
  process.on("SIGINT", () => onStop("SIGINT"));
  process.on("SIGTERM", () => onStop("SIGTERM"));
}

async function runDaemon(url: string, only: JobId | null): Promise<void> {
  const workSql = postgres(url, { max: 2, idle_timeout: 10, connection: PG_CONNECTION });
  const db = drizzle(workSql, { schema }) as unknown as Db;
  // 잠금·LISTEN 전용 연결 — Drizzle 풀과 **별개**다. advisory lock은 세션에 붙으므로 풀이 돌려쓰는
  // 커넥션에 걸면 그 커넥션이 반환·재사용되는 순간 조용히 풀린다. reserve()로 한 커넥션을 프로세스
  // 수명 내내 쥔다(postgres.js의 listen은 그와 별개로 자기 연결을 쓴다 — 끊기면 자동 재-LISTEN).
  const ctl = postgres(url, { max: 1, connection: { ...PG_CONNECTION, application_name: "ah-note-runner" } });
  const caller = makeCaller();
  let lock: Awaited<ReturnType<typeof ctl.reserve>> | null = null;
  let listener: { unlisten: () => Promise<void> } | null = null;
  let poll: SafetyPoll | null = null;
  let tick: ReturnType<typeof setInterval> | null = null;
  installStopHandlers();

  try {
    lock = await ctl.reserve();
    const held = lock;
    const startup = await runDaemonStartup({
      tryLock: async () => {
        const [row] = await held<{ locked: boolean }[]>`select pg_try_advisory_lock(${NOTE_RUNNER_LOCK_KEY}) as locked`;
        return row?.locked === true;
      },
      wake: () => notifyNoteRunner(db, formatSignal({ kind: "tick" })),
      abortUnfinishedRuns: () => abortUnfinishedRuns(db),
      loadPaused: async () => pausedProviders(await loadLlmPolicy(db), new Date()),
      log,
    });
    if (!startup.ok) return; // 잠금 실패 — 신호는 보냈다. exit 0으로 조용히 끝난다.
    // 맥박(브리프 B1) — 기동 1회(start) + 안전망마다(beat). 던지지 않는다: 기동 쓰기가 실패해도 데몬은 서고, 그 빚은
    // 다음 안전망 틱이 틱 대신 기동 쓰기로 갚는다(옛 데몬의 started_at이 남지 않게 — createTickBeat). 재진입 없음·첫 실패와 복구만 로그.
    const heartbeat = createTickBeat({
      start: () => markDaemonStart(db, new Date()),
      tick: () => markDaemonTick(db, new Date()),
    }, log);
    await heartbeat.start();
    // 이제 맥박 행의 주인이다 — 멈출 때 정지 시각·사유를 그 행에 적는다(noteStop — 한 번, 시간 상한).
    recordStop = (reason) => markDaemonStop(db, new Date(), reason);
    const seeded = await seedDailyCounter(db, mem);
    if (seeded > 0) log(`오늘 LLM 호출 ${seeded}회를 일일 총량에 되살렸다(재시작이 총량을 새로 채우지 않게 — 화면의 오늘 호출과 같은 수)`);

    log(`데몬 시작 — 잠금 ${NOTE_RUNNER_LOCK_KEY}·채널 ${NOTE_RUNNER_CHANNEL}`
      + `·안전망 ${NOTE_RUNNER_SAFETY_POLL_MS}ms·틱 ${JOB_TICK_MS / 60_000}분`
      + `·${only ? `잡 ${only}만` : `잡 ${JOB_IDS.length}종 라운드로빈`}`);
    // 깨우기를 첫 판정보다 **먼저** 건다(09-20 실측 — 기동 직후 긴 회차 동안 온 신호가 유실됐다). pump는
    // running 가드로 직렬이라 먼저 걸어도 신호는 mem.signals에 쌓이고 다음 걸음의 입력이 된다.
    listener = await ctl.listen(NOTE_RUNNER_CHANNEL, (payload) => {
      const s = parseSignal(payload);
      if (!s) { log(`알 수 없는 신호 무시: ${payload}`); return; }
      log(`신호 ${payload}`);
      mem.signals.push(s);
      void pump(db, caller, only);
    });
    /**
     * 안전망 틱 1회의 잠금 점검 — **잠금 점검 먼저, 그다음 틱 기록·판정**(리뉴얼 전과 같은 규율 · 순서는 makeSafetyTick).
     * advisory lock은 세션에 붙으므로 이 커넥션이 조용히 끊겼다 다시 붙으면 잠금만 사라진다:
     * 프로세스는 멀쩡한데 둘째 러너가 들어와 같은 단위를 동시에 돈다. 상실이면 **이 프로세스가 물러난다**
     * — 스케줄러가 1분 뒤 되살리고, 그때 잠금을 쥔 쪽이 하나로 남는다(먼저 죽는 쪽이 늘 안전한 쪽이다).
     * 점검 자체가 실패하면(DB 일시 장애) 판단을 미룬다.
     */
    const checkLock = async (): Promise<void> => {
      try {
        const [row] = await held<{ n: number }[]>`
          select count(*)::int as n from pg_locks
          where locktype = 'advisory' and objid = ${NOTE_RUNNER_LOCK_KEY} and pid = pg_backend_pid()`;
        let reacquired = false;
        if (Number(row?.n ?? 0) === 0) {
          const [r] = await held<{ locked: boolean }[]>`select pg_try_advisory_lock(${NOTE_RUNNER_LOCK_KEY}) as locked`;
          reacquired = r?.locked === true;
        }
        const health = lockHealth(Number(row?.n ?? 0), reacquired);
        if (health === "lost") {
          log("잠금 상실 — 다른 러너가 있음. 이 프로세스는 물러난다(스케줄러가 1분 뒤 재시작)");
          // 맥박 행에는 적지 않는다 — 잠금을 쥔 다른 데몬이 같은 행을 쓰고 있어, 여기서 정지를 적으면 살아 있는 데몬이 멈춘 것으로 남는다.
          recordStop = null;
          stopReason = "잠금 상실 — 다른 러너가 있음";
          process.exit(1);
        }
        if (health === "reacquired") log("잠금이 끊겼다 다시 잡혔다(연결 재수립) — 계속 진행");
      } catch (e) {
        log(`잠금 확인 실패(다음 주기에 다시 본다): ${formatRunError(e)}`);
      }
    };
    // 틱 = 데몬이 살아서 판정하고 있다는 맥박(브리프 B1 — 화면이 "틱"과 "마지막 작업"을 가른다). pump 안이 아니라
    // 안전망 경로에 걸어 긴 호출 동안에도 찍힌다. 쓰기 실패는 삼키고 첫 실패·복구만 로그(createTickBeat).
    const safetyTick = makeSafetyTick({
      checkLock,
      beat: heartbeat.beat,
      pump: () => pump(db, caller, only),
    });
    // 안전망은 startSafetyPoll(가짜 타이머로 못박은 조각)에 맡긴다. 여기서 setInterval을 직접 부르면
    // 주기 리터럴과 예외 삼킴이 테스트 밖으로 새어 나간다.
    // 기동 만회 pump **앞**에 건다(깨우기를 첫 판정보다 먼저 거는 것과 같은 규율): 백로그가 있으면 첫 판이 최대
    // PUMP_STEP_CAP 걸음(걸음당 LLM 수 분) 돌고, 그동안 안전망이 없으면 맥박이 기동 시각에 멎어 재시작마다 "틱 지연"
    // 오경보가 난다. 첫 발화는 +30초이고, 그때 pump가 돌고 있으면 running 가드가 곧바로 돌려보낸다(점검·틱만 찍힌다).
    // tests/jobs/daemon-guards.test.ts가 이 순서를 소스에서 못박는다.
    poll = startSafetyPoll(() => { void safetyTick(); }, NOTE_RUNNER_SAFETY_POLL_MS,
      (e) => log(`안전망 폴링 오류(다음 주기에 다시 본다): ${formatRunError(e)}`));
    // 기동 만회: 꺼져 있던 동안 도래한 주기 잡·밀린 배치·백로그는 첫 판정이 자연히 고른다(별도 코드 없음).
    mem.signals.push({ kind: "tick" });
    await pump(db, caller, only);
    // 60분 틱 — 판정은 신호 종류를 가리지 않으므로 이 틱은 "로그에 남는 정시 깨우기"다(안전망이 같은
    // 판정을 더 자주 부른다). partial 회차의 "다음 틱" 대기(backoff.ts 1단계)와 값이 같다(별도 상수).
    tick = setInterval(() => { mem.signals.push({ kind: "tick" }); void pump(db, caller, only); }, JOB_TICK_MS);

    await new Promise<void>((resolve) => {
      if (stopping && !running) { resolve(); return; }
      idleResolve = resolve;
    });
    log("종료");
  } catch (e) {
    // 데몬 본체가 던졌다(기동 뒤 LISTEN 실패 등) — 사유를 정지 기록에 싣고 그대로 올린다(main이 exit 1).
    stopReason ??= `데몬 오류 — ${formatRunError(e)}`;
    throw e;
  } finally {
    // 정지 기록은 연결을 닫기 **전에**(맥박 행의 주인일 때만 — recordStop). 정상 종료면 신호 사유, 없으면 "정상 종료".
    await noteStop(stopReason ?? "정상 종료");
    if (poll) poll.stop();
    if (tick) clearInterval(tick);
    if (listener) { try { await listener.unlisten(); } catch { /* 종료 경로 — 무시 */ } }
    if (lock) {
      // 연결을 닫기만 해도 커널이 풀지만, 명시 해제가 있으면 다음 기동이 곧바로 잠금을 잡는다.
      try { await lock`select pg_advisory_unlock(${NOTE_RUNNER_LOCK_KEY})`; } catch { /* 무시 */ }
      lock.release();
    }
    await ctl.end({ timeout: 5 });
    await workSql.end({ timeout: 5 });
  }
}

/**
 * `--once` — 잠금을 쥐고 돌 수 있는 잡이 없을 때까지 걸음을 반복한 뒤 끝난다(창·주기·상한 준수).
 * `--job <id>`가 있으면 그 잡만 싣고 첫 걸음을 수동으로 연다(계약 해석 10). `process.exit(0)`이 아니라
 * `return`인 이유: finally가 잠금을 풀고 연결을 닫는다(중간 exit는 그 정리를 건너뛴다).
 */
async function runOnce(url: string, job: JobId | null): Promise<void> {
  const workSql = postgres(url, { max: 2, idle_timeout: 10, connection: PG_CONNECTION });
  const db = drizzle(workSql, { schema }) as unknown as Db;
  const ctl = postgres(url, { max: 1, connection: { ...PG_CONNECTION, application_name: "ah-note-run-once" } });
  const caller = makeCaller();
  let lock: Awaited<ReturnType<typeof ctl.reserve>> | null = null;
  installStopHandlers();
  try {
    lock = await ctl.reserve();
    const held = lock;
    const startup = await runDaemonStartup({
      tryLock: async () => {
        const [row] = await held<{ locked: boolean }[]>`select pg_try_advisory_lock(${NOTE_RUNNER_LOCK_KEY}) as locked`;
        return row?.locked === true;
      },
      // 데몬이 살아 있다 — --job이면 수동 요청 표지(NOTIFY 유실 대비)를 남기고 그 잡을 깨운다. 아니면 판정만 깨운다.
      wake: async () => {
        if (job) {
          await requestManual(db, job);
          await notifyNoteRunner(db, formatSignal({ kind: "run", jobId: job }));
        } else {
          await notifyNoteRunner(db, formatSignal({ kind: "tick" }));
        }
      },
      abortUnfinishedRuns: () => abortUnfinishedRuns(db),
      loadPaused: async () => pausedProviders(await loadLlmPolicy(db), new Date()),
      log,
    });
    if (!startup.ok) return;
    await seedDailyCounter(db, mem);
    if (job) mem.manual.add(job);
    const r = await drainSteps(loopDeps(db, caller, job), { cap: ONCE_STEP_CAP, shouldStop: () => stopping });
    log(`--once 끝 — ${r.steps}걸음(${r.reason === "idle" ? "더 돌 잡 없음"
      : r.reason === "stop" ? "종료 요청" : "걸음 상한 — 남은 일은 데몬이 잇는다"})`);
  } finally {
    if (lock) {
      try { await lock`select pg_advisory_unlock(${NOTE_RUNNER_LOCK_KEY})`; } catch { /* 무시 */ }
      lock.release();
    }
    await ctl.end({ timeout: 5 });
    await workSql.end({ timeout: 5 });
  }
}

async function main() {
  installExitLogging();
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL 없음 — --env-file=.env.local 확인");
  const args = parseRunnerArgs(process.argv); // 잘못된 인자면 throw — 아무 잡도 돌지 않는다
  if (args.once) await runOnce(url, args.job);
  else await runDaemon(url, args.job);
}

main().catch((e) => {
  stopReason ??= `기동·실행 오류 — ${formatRunError(e)}`;
  console.error(e);
  process.exit(1);
});
