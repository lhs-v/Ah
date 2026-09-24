/**
 * 잡 러너 데몬 — dev 서버 없이 tsx로 직접 실행하는 **상주 프로세스 하나**(실행 구조 리뉴얼 §3).
 * 잡 레지스트리(src/jobs/registry.ts)의 14잡(LLM 8 + 수확 6)을 라운드로빈으로 한 단위씩 돌린다.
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
 *            (NOTIFY 유실 대비 + 잠금 건강 확인 → 상실이면 exit 1) + 60분 틱.
 *   SIGINT/SIGTERM은 진행 중 단위를 마치고 멈춘다(두 번째 신호는 즉시 종료). stdout은 run-hidden.vbs가
 *   logs/notes-run.log로 남긴다(창 숨김 실행).
 *
 * 본체(교체 — §3): 깨어날 때마다 걸음(runLoopStep, src/jobs/loop.ts)을 반복한다 — 입력 조립
 * (buildSchedulerInput: 정책·이력·hasWork·링·정지·일일 총량) → pickNextJob(순수) → 행 열기(run-record: 한
 * 단위 잡은 60분 버킷 행, 회차 잡은 회차 행 — 실행 동안 finished_at null = 진행 중) → 실행(runOne 1단위 |
 * runRound 1회차) → 행 닫기 → 한도면 그 공급자 정지 → 다시 입력 조립. 고를 잡이 없으면 대기. 한 번에 한 단위만 돌고 재판정하는 이유: 종전 판정은
 * 노트 백로그가 있는 동안 틱을 노트가 가져가 배치·큐레이션이 굶었다(§1 실측). 판정·기록·집행은 전부
 * 테스트가 닿는 src/jobs/*에 있고 이 파일은 연결·타이머·프로세스 신호만 쥔다(import하면 main()이 도는
 * 파일이라 테스트가 못 닿는다).
 *
 * LLM 호출은 프로세스당 하나의 createLlmCaller(src/jobs/llm-call.ts)다 — 명령 1회 실행(execCommand)만
 * 여기 남는다(execFileSync·임시 파일·한도 판정 입구는 OS 결합이라). 기동 만회(꺼져 있던 동안 도래한 주기
 * 잡·밀린 배치·백로그)는 별도 코드가 없다: 기동 직후 첫 판정이 자연히 그것들을 고른다.
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as schema from "@/db/schema";
import { NOTE_RUNNER_LOCK_KEY, NOTE_RUNNER_CHANNEL, NOTE_RUNNER_SAFETY_POLL_MS } from "@/db/schema";
import type { Db } from "@/db/client";
// 세션 tz 고정(I-2) — 이 프로세스가 쓰는 시각이 웹 풀과 같은 뜻이어야 한다(pg-options.ts 도크).
import { PG_CONNECTION } from "@/db/pg-options";
import { formatRunError, abortUnfinishedRuns } from "@/ops/job-runs";
import { embed } from "@/embeddings/model";
import { notifyNoteRunner } from "@/notes/notify";
import { runDaemonStartup } from "@/notes/daemon-startup";
import { limitFromExecError, readProviderOutput, LimitError } from "@/notes/llm-limit";
import { resolveCodexExecutable, CLAUDE_CALL_TIMEOUT_MS, type ProviderCommand } from "@/notes/llm-provider";
import { JOB_IDS, type JobId } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import { JOB_REGISTRY } from "@/jobs/registry";
import type { JobCtx } from "@/jobs/runners/types";
import { createLlmCaller, type LlmCaller } from "@/jobs/llm-call";
import { loadLlmPolicy, loadJobPolicies, pauseProvider, requestManual } from "@/jobs/policy";
import { pickNextJob, routeProvider } from "@/jobs/scheduler";
import { parseSignal, formatSignal } from "@/jobs/signals";
import { lockHealth, startSafetyPoll, type SafetyPoll } from "@/jobs/daemon-guards";
import {
  createDaemonMemory, buildSchedulerInput, consumeManual, noteStep, seedDailyCounter, pausedProviders, isRoundJob, rateRemainingOf,
  JOB_TICK_MS,
} from "@/jobs/state";
import { openRound, closeRound, recordUnitStart, recordUnitEnd } from "@/jobs/run-record";
import {
  drainSteps, executeJob, routedPolicy, parseRunnerArgs, createLimitObserver, PUMP_STEP_CAP, ONCE_STEP_CAP,
  type LoopDeps,
} from "@/jobs/loop";

function log(msg: string) { console.log(`[note-run ${new Date().toISOString()}] ${msg}`); }

/** codex 실행 파일은 회차당 한 번만 찾는다(호출마다 `where`를 띄우면 회당 수십 회 프로세스 낭비).
 *  탐색 규칙(PATH → Codex 데스크톱 번들 최신)은 llm-provider.ts에 있고 여기는 OS 접근만 주입한다. */
const codexExecutable = resolveCodexExecutable({
  which: (n) => {
    try {
      // stdio: 미설치 환경에서 `where`가 stderr로 내는 "INFO: …찾을 수 없습니다"가 매 회차 로그에
      // 섞이지 않게 버린다(없음은 catch·빈 줄로 이미 말한다).
      const lines = execFileSync(process.platform === "win32" ? "where" : "which", [n],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
        .split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "");
      // `where`는 **여러 줄**을 낸다. npm 전역 설치는 확장자 없는 sh 스크립트(`codex`)와 `codex.cmd`를
      // 나란히 놓고 sh 쪽이 먼저 나오는데, 그걸 집으면 cmd.exe가 실행하지 못한다 — 실행 가능한
      // 확장자를 가진 줄을 우선한다(리눅스 `which`는 한 줄뿐이라 영향 없음).
      return lines.find((l) => /\.(exe|cmd|bat)$/i.test(l)) ?? lines[0] ?? null;
    } catch { return null; }
  },
  localAppData: process.env.LOCALAPPDATA,
  glob: (dir) => {
    try {
      return fs.readdirSync(dir)
        .map((d) => path.join(dir, d, "codex.exe"))
        .filter((p) => fs.existsSync(p))
        .map((p) => ({ path: p, mtimeMs: fs.statSync(p).mtimeMs }));
    } catch { return []; }
  },
});

/** 조립된 명령 1회 실행 — stdin 프롬프트·텍스트 반환. 실패는 throw(호출부가 논문/개념 단위로 격리).
 *  Windows: claude는 npm 심(claude.cmd)이라 확장자 없는 execFile은 ENOENT, .cmd 직접 spawn은
 *  Node의 EINVAL 가드에 걸린다 — win32는 shell 경유. 셸 경유에서 Node는 file·args를 **인용 없이
 *  공백으로 잇는다**(quoteForShell 참조 — codex 실행 파일이 `C:\Program Files\…`면 그대로 깨진다).
 *  env: 공급자 모듈이 CODEX_HOME만 돌려준다 — **머지**다(치환하면 PATH·인증 환경이 통째로 날아간다).
 *  codex는 버전에 따라 stdout이 비고 `-o` 파일만 차는 일이 있어 그때만 파일을 본다(조립이 via로 말해준다). */
function execCommand(cmd: ProviderCommand): string {
  const isWin = process.platform === "win32";
  const run = (): string => execFileSync(isWin ? quoteForShell(cmd.file) : cmd.file,
    isWin ? cmd.args.map(quoteForShell) : cmd.args, {
      // timeout은 llm-provider의 상수 한 원천 — 데몬의 "진행 중 호출을 마치고 종료" 대기 상한이
      // 이 값이다(§7.6). 여기만 바꾸면 종료 안내가 조용히 거짓말한다.
      input: cmd.prompt, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: CLAUDE_CALL_TIMEOUT_MS, shell: isWin,
      env: cmd.env ? { ...process.env, ...cmd.env } : process.env,
      // stderr도 pipe(T5 실측): codex exec는 진행 로그로 **프롬프트 전문**을 stderr에 되뿌린다(호출당 80줄+).
      // 기본값(부모 stderr 상속)이면 회차 로그가 프롬프트로 덮인다. pipe여도 실패 예외의 .stderr는 채워지므로
      // llm-call(Task 5) 폴백 로그의 사유(stderr 우선)는 그대로 살아 있다(claude -p는 성공 시 stderr가 비어 차이가 없다).
      stdio: ["pipe", "pipe", "pipe"],
    });
  // 한도 판정은 raw 텍스트가 나오는 **이 한 자리**에 건다(§8.1): 성공 경로는 봉투를 풀고(claude),
  // 예외 경로는 stdout+stderr로 사유를 가른다. 판정 자체는 llm-limit(순수)에 있고 여기는 입구를
  // 고르기만 한다 — 이 파일에 규칙을 적으면 테스트가 영원히 못 본다.
  try {
    if (cmd.output.via === "stdout-or-file") {
      const outPath = cmd.output.path;
      // finally인 이유: codex가 던져도(timeout·비정상 종료) 임시 파일은 지운다 — 안 그러면 실패가
      // 잦은 회차마다 %TEMP%에 ah-llm-*.md가 쌓인다. 삭제 실패는 회차를 죽일 일이 아니다.
      try {
        const out = run();
        const fromFile = fs.existsSync(outPath) ? fs.readFileSync(outPath, "utf8") : "";
        return readProviderOutput(cmd.provider, out.trim() !== "" ? out : fromFile);
      } finally {
        try { fs.rmSync(outPath, { force: true }); } catch { /* 정리 실패는 삼킨다 */ }
      }
    }
    return readProviderOutput(cmd.provider, run());
  } catch (e) {
    if (e instanceof LimitError) throw e; // 성공 경로가 이미 판정한 것 — 두 번 판정하지 않는다
    const limit = limitFromExecError(cmd.provider, e);
    if (limit) throw limit;
    throw e; // 한도가 아니면 원 예외 그대로(stack·stderr가 살아 있어야 진단이 된다)
  }
}

/** win32 셸 경유 전용 인용 — 공백이 든 토큰만 감싼다(이미 `"`로 시작하면 그대로 둔다).
 *  Node의 `shell: true`는 file·args를 그대로 공백으로 이어 `cmd.exe /d /s /c "…"`에 넘기므로
 *  공백이 든 경로가 두 토큰으로 쪼개진다. 공급자 조립이 값에 공백을 두지 않는 계약이라
 *  (`-c model_reasoning_effort="high"`) 실제로 감싸지는 것은 실행 파일 경로 정도다. */
function quoteForShell(token: string): string {
  return /\s/.test(token) && !token.startsWith('"') ? `"${token}"` : token;
}

// ── 데몬 상태(프로세스 한 벌) ────────────────────────────────────────────────
let running = false;                    // 직렬 보장 — 걸음은 한 번에 하나
let stopping = false;                   // SIGINT/SIGTERM
let idleResolve: (() => void) | null = null;
/** 판정 입력의 메모리 몫 — 시간당 링·일일 카운터·받은 신호·수동 요청(state.ts DaemonMemory). */
const mem = createDaemonMemory();
/** 호출기 onLimit 관찰 통(loop.ts LimitObserver — 최종 리뷰 m1). 걸음이 꺼내 StepOutcome.limit으로 승격한다. */
const limitSeen = createLimitObserver();

/**
 * 프로세스당 LLM 호출기 하나(Task 5 · 판정 R6). 명령 1회 실행은 위 execCommand(OS 결합)를 넘긴다.
 * onLimit: 폴백이 답해 호출이 **성공해도** 주 공급자의 한도는 여기로 온다 — 정지를 걸어 두지 않으면 다음
 * 단위가 막힌 주 공급자를 또 먼저 두드린다. 콜백은 동기라 여기서는 **적기만** 하고(limitSeen), 정지 저장은
 * 걸음(loop.ts runLoopStep)이 행을 닫은 뒤 기다려서 건다 — 다음 걸음의 입력 조립 전에 DB에 있다(종전의 흘려보낸
 * 저장은 그 순서를 보장하지 못했다). resetAt null = "지금+1h 탐침"(판정 R2).
 */
function makeCaller(): LlmCaller {
  return createLlmCaller({
    exec: execCommand,
    run: {
      cwd: process.cwd(), isWin: process.platform === "win32", codexExecutable, env: process.env,
      outputFile: () => path.join(os.tmpdir(), `ah-llm-${process.pid}-${Date.now()}.md`),
    },
    log,
    onLimit: (e) => {
      log(`한도 관찰 — ${e.provider}${e.resetAt ? ` · 재설정 ${e.resetAt.toISOString()}` : " · 재설정 미상(1시간 뒤 탐침)"}`);
      limitSeen.note({ provider: e.provider, resetAt: e.resetAt });
    },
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
      // 전역 행 1회 → 잡 정책 해석(최종 리뷰 m4 — 라우팅의 정지 칸과 유효 정책이 같은 스냅샷).
      const llm = await loadLlmPolicy(db);
      const policies = await loadJobPolicies(db, llm);
      const base = policies[jobId];
      // 주 공급자가 정지면 폴백 쪽 전역 칸으로 바꿔 탄다(판정 R11) — 정지 공급자를 매 단위 두드리지 않게.
      // 주가 살아 있어도 폴백 공급자가 정지면 폴백을 닫는다(최종 리뷰 M1 — 규칙은 routedPolicy 한 벌).
      const at = new Date();
      const policy = JOB_META[jobId].usesProvider
        ? routedPolicy(base, llm, routeProvider(base, { claude: llm.pausedClaudeUntil, codex: llm.pausedCodexUntil }, at), at)
        : base;
      // 호출 수는 러너가 결과 counters에 싣는다(Task 4 trackLlm — R35) — 여기서 호출기를 감싸 따로 세지 않는다.
      // 폴백 칸은 유효 정책(fallbackProvider·fallbackModel·fallbackEffort)이 이미 싣고 있다 — forPolicy는 정책 하나만 받는다.
      const ctx: JobCtx = {
        db, policy, llm, embed, log, manual,
        rateRemaining: rateRemainingOf(mem, jobId, policy.perHour, at), // 배치 회차 크기 상한(최종 리뷰 m2)
        callLlm: caller.forPolicy(policy),
        shouldStop: () => stopping,
      };
      limitSeen.take(); // 걸음 밖에서 쌓인 관찰은 이 걸음의 것이 아니다(호출은 걸음 안에서만 난다 — 방어)
      return executeJob(JOB_REGISTRY[jobId], ctx, limitSeen.take);
    },
    recordUnitEnd: async (open, u, extra) => { await recordUnitEnd(db, open, u, extra); },
    closeRound: (runId, r, extra) => closeRound(db, runId, r, extra),
    afterStep: (jobId, step, now) => noteStep(mem, jobId, step, now),
    pause: async (provider, until) => { await pauseProvider(db, provider, until); },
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
    if (stopRequests >= 2) { log(`${name} 재수신 — 즉시 종료(진행 중 호출은 버린다)`); process.exit(130); }
    stopping = true;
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
    // 기동 만회: 꺼져 있던 동안 도래한 주기 잡·밀린 배치·백로그는 첫 판정이 자연히 고른다(별도 코드 없음).
    mem.signals.push({ kind: "tick" });
    await pump(db, caller, only);
    /**
     * 안전망 틱 1회 — **잠금 점검 먼저, 그다음 판정**(리뉴얼 전과 같은 규율).
     * advisory lock은 세션에 붙으므로 이 커넥션이 조용히 끊겼다 다시 붙으면 잠금만 사라진다:
     * 프로세스는 멀쩡한데 둘째 러너가 들어와 같은 단위를 동시에 돈다. 상실이면 **이 프로세스가 물러난다**
     * — 스케줄러가 1분 뒤 되살리고, 그때 잠금을 쥔 쪽이 하나로 남는다(먼저 죽는 쪽이 늘 안전한 쪽이다).
     * 점검 자체가 실패하면(DB 일시 장애) 판단을 미룬다.
     */
    const safetyTick = async (): Promise<void> => {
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
          process.exit(1);
        }
        if (health === "reacquired") log("잠금이 끊겼다 다시 잡혔다(연결 재수립) — 계속 진행");
      } catch (e) {
        log(`잠금 확인 실패(다음 주기에 다시 본다): ${formatRunError(e)}`);
      }
      await pump(db, caller, only);
    };
    // 안전망은 startSafetyPoll(가짜 타이머로 못박은 조각)에 맡긴다. 여기서 setInterval을 직접 부르면
    // 주기 리터럴과 예외 삼킴이 테스트 밖으로 새어 나간다.
    poll = startSafetyPoll(() => { void safetyTick(); }, NOTE_RUNNER_SAFETY_POLL_MS,
      (e) => log(`안전망 폴링 오류(다음 주기에 다시 본다): ${formatRunError(e)}`));
    // 60분 틱 — 판정은 신호 종류를 가리지 않으므로 이 틱은 "로그에 남는 정시 깨우기"다(안전망이 같은
    // 판정을 더 자주 부른다). partial 회차의 "다음 틱" 대기(backoff.ts 1단계)와 값이 같다(별도 상수).
    tick = setInterval(() => { mem.signals.push({ kind: "tick" }); void pump(db, caller, only); }, JOB_TICK_MS);

    await new Promise<void>((resolve) => {
      if (stopping && !running) { resolve(); return; }
      idleResolve = resolve;
    });
    log("종료");
  } finally {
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
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL 없음 — --env-file=.env.local 확인");
  const args = parseRunnerArgs(process.argv); // 잘못된 인자면 throw — 아무 잡도 돌지 않는다
  if (args.once) await runOnce(url, args.job);
  else await runDaemon(url, args.job);
}

main().catch((e) => { console.error(e); process.exit(1); });
