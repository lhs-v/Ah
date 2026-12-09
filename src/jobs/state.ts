/**
 * 스케줄러 입력 조립(실행 구조 리뉴얼 §3 · Task 7) — 판정(pickNextJob)은 순수라 DB·메모리를 모른다. 그 입력
 * SchedulerInput을 **한 자리에서** 긁어 오는 것이 이 모듈이다: 정책 표(llm_policy·job_policy · 호출 종류 정책 llm_kind_policy) ·
 * job_runs 최근(마지막 실행·마지막 성공·백오프) · 잡별 hasWork · 메모리(시간당 링·일일 카운터·받은 신호·
 * 수동 요청·비싼 셈 잡의 hasWork 캐시 — workCacheFresh).
 *
 * 왜 러너 파일이 아니라 여기인가: scripts/note-run.ts는 import하면 프로세스가 도는 파일이라 테스트가
 * 못 닿는다. 입력 조립이 틀리면 판정이 맞아도 데몬은 틀린 잡을 고른다 — PGlite로 못박는 자리에 둔다.
 *
 * 메모리(DaemonMemory)가 DB가 아닌 이유: 시간당 상한·일일 총량은 **이 프로세스의 예산 집행**이다(스펙 §3).
 * 일일 카운터만 기동 때 job_runs의 오늘 호출 수로 되살린다(seedDailyCounter → run-record todayLlmCalls — 화면의
 * "오늘 호출"과 같은 한 정의, 판정 R35) — 재시작으로 총량이 새로 차면 상한이 무의미해진다. 링은 되살리지
 * 않는다(재시작은 드물고, 버킷 행에는 단위별 시각이 없어 재료도 없다).
 *
 * 백오프 판정(판정 R39)도 여기 한 벌이다: runFactsOf/loadRunFacts — 회차 잡(isRoundJob)만 Task 3 jobBackoffUntil.
 * 화면(Task 8 view.ts)도 이 함수를 불러 "화면은 백오프인데 데몬은 돈다"가 생기지 않게 한다.
 */
import { desc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { jobRuns, type LlmProvider } from "@/db/schema";
import { JOB_IDS, type JobId } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import {
  loadLlmPolicy, loadJobPolicyRows, loadKindPolicyRows, clearManual, installedRecommendations, providerPauses, resolveCallPolicies, resolveJobPolicies, type LlmPolicy,
} from "@/jobs/policy";
import { LLM_PROVIDERS } from "@/jobs/llm-vocab";
import { RateWindow, dailyCounter, type DailyCounter } from "@/jobs/rate-window";
import { jobBackoffUntil, type RunRowLite } from "@/jobs/backoff";
import { inWindow, isPaused, periodicDue, type JobState, type SchedulerInput } from "@/jobs/scheduler";
import type { Signal } from "@/jobs/signals";
import type { CallLlm, JobCtx, JobDef } from "@/jobs/runners/types";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import { todayLlmCalls } from "@/jobs/run-record";
import { formatRunError, isDoneRun, isOkRun } from "@/ops/job-runs";

/** 60분 틱 — 데몬의 정시 깨우기 주기. partial 회차의 "다음 틱" 대기(backoff.ts — 실패 억제 1단계
 *  NOTE_RUNNER_FAIL_COOLDOWN_MS)와 값이 같다(별도 상수 — 한쪽을 바꾸면 다른 쪽은 따라오지 않는다). */
export const JOB_TICK_MS = 60 * 60_000;
/**
 * 비싼 셈 잡 hasWork 캐시의 수명(브리프 B1 — 틱 주기와 분리). 종전에는 JOB_TICK_MS(60분)를 같이 써서 신호 없이 바뀐 DB
 * (웹 경로·다른 프로세스의 쓰기)를 최대 60분 늦게 알았다. 값은 실측으로 정했다 — 2026-10-02 실 DB 읽기 전용 탐침
 * (default_transaction_read_only, 1회 비용·3회 중앙값): enrich 13~15ms · authors 43~44ms · s2 ≈0ms(count 1문장) ·
 * curate·cwc·github·conferences·rebuild 0ms(상수 1) — 합 58ms(콜드 ≈100ms). 1초 안쪽이라 5분: 30초 안전망 열 번에
 * 한 번 다시 세도 데몬 부담은 무시할 수준이고, 놓친 변화의 지연 상한은 60분 → 5분이 된다. enrich의 entity_revisions
 * 스캔·authors의 전 저자 로드가 커져 합이 1초를 넘으면 비용에 비례해 다시 정한다(status-data.ts D 스캔 도크와 같은 임계).
 */
export const WORK_CACHE_TTL_MS = 5 * 60_000;
/** 잡별로 읽는 최근 행 수 — 백오프 대기에 24h 상한이 있어 연속 실패가 더 길어도 답이 같다. */
export const RUN_FACT_ROWS = 20;

export type DaemonMemory = {
  /** 잡별 시간당 링(perHour가 있는 잡만 — 주기 잡은 주기가 예산이다). */
  rate: Map<JobId, RateWindow>;
  /** 일일 총량 카운터(usesProvider 잡의 LLM 호출 수 합, 로컬 자정 리셋). */
  daily: DailyCounter;
  /** LISTEN으로 받아 아직 판정에 안 넘긴 신호. */
  signals: Signal[];
  /** `run:<id>`로 받은 수동 요청 — DB 표지(manual_requested_at)와 합집합. 소비는 consumeManual. */
  manual: Set<JobId>;
  /** 비싼 셈(cheapBacklog=false — enrich·curate·recommend·수확) 잡의 마지막 hasWork(값·센 시각) — 다시 셀 때까지 판정 입력으로
   *  재사용한다(workCacheFresh). */
  work: Map<JobId, WorkCount>;
};

export type WorkCount = { value: number; at: Date };

export function createDaemonMemory(): DaemonMemory {
  return { rate: new Map(), daily: dailyCounter(), signals: [], manual: new Set(), work: new Map() };
}

/**
 * hasWork 캐시를 그대로 써도 되나(최종 리뷰 M2) — 데몬은 걸음마다(한 판 최대 PUMP_STEP_CAP·30초 안전망마다) 입력을
 * 다시 조립하는데, 배치·주기 잡의 hasWork는 비싸다(검증기 선별 SQL 3~4문장 ×3·수확 잡 전수 로드 등). 그 수가 바뀌는
 * 사건은 셋뿐이라 그때만 다시 센다:
 *   (a) 그 잡의 단위·회차가 돌았다 — noteStep이 그 잡의 캐시를 지운다(빈손 걸음 포함: 셈이 틀렸다는 뜻이다).
 *   (b) 이번 조립에 신호가 있다(tick·run:·paper_ready·resume — 바깥 세계가 바뀌었다는 알림. resume은 단위 억제를
 *       비워 verify 셈이 바뀐다). 신호 0건 = 30초 안전망·한 판 안의 다음 걸음이라 캐시를 쓴다.
 *   (c) 센 지 WORK_CACHE_TTL_MS(5분 — 틱 주기와 따로, 브리프 B1 실측)가 지났다 — 신호를 놓친 변화(다른 프로세스·웹
 *       경로의 DB 쓰기)의 상한.
 * 캐시 대상은 **비싼 셈만**(재리뷰 N1·N2① — meta.cheapBacklog === false: enrich·curate·recommend·수확 7). cheapBacklog 잡
 * (note·suggest·verify.*·affiliations·spotlight — 싼 SQL count·존재 질의, 웹 표가 렌더마다 부르는 것과 같은 셈)은 상시 다시 센다: 캐시로 아낄
 * 비용이 없고, 틀린 셈(억제·재개로 바뀐 verify 대상)을 안고 갈 이유만 생긴다. 호출부가 가른다.
 */
function workCacheFresh(c: WorkCount | undefined, hasSignals: boolean, now: Date): c is WorkCount {
  return c != null && !hasSignals && now.getTime() - c.at.getTime() < WORK_CACHE_TTL_MS;
}

/** 그 잡의 링 — 없으면 만들고, 정책 상한이 바뀌었으면 최근 기록을 보존해 늘이거나 줄인다(Task 3 resize). */
export function rateWindowOf(mem: DaemonMemory, jobId: JobId, perHour: number): RateWindow {
  const cur = mem.rate.get(jobId);
  if (cur) {
    if (cur.perHour !== perHour) cur.resize(perHour);
    return cur;
  }
  const next = new RateWindow(perHour);
  mem.rate.set(jobId, next);
  return next;
}

/** 그 잡의 시간당 링 잔여 — perHour 없는 잡(주기)은 Infinity. 판정 입력(buildSchedulerInput)과 실행 컨텍스트
 *  (데몬 run 배선의 JobCtx.rateRemaining — 배치 회차 크기. 구 judge가 읽었고 현재 소비 러너 0)가 같은 값을 읽는 한 벌. */
export function rateRemainingOf(mem: DaemonMemory, jobId: JobId, perHour: number | null, now: Date): number {
  return perHour == null ? Number.POSITIVE_INFINITY : rateWindowOf(mem, jobId, perHour).remaining(now);
}

/** 지금 한도로 정지 중인 공급자(until이 미래). null = 정지 아님, 지난 until = 자동 재개(판정 R2). */
export function pausedProviders(
  llm: Parameters<typeof providerPauses>[0], now: Date,
): LlmProvider[] {
  const until = providerPauses(llm);
  return LLM_PROVIDERS.filter((p) => isPaused(until[p], now));
}

/** 회차 잡인가 — 레지스트리에서 runRound를 가진 잡(주기 잡과 batch 회차 잡 spotlight — Task 4 디스패치 규약. 구 judge도 여기 속했다). 데몬(note-run)·
 *  입력 조립·화면(Task 8)이 같은 답을 쓴다. */
export function isRoundJob(def: Pick<JobDef, "runRound">): boolean {
  return def.runRound != null;
}

export type RunFactRow = RunRowLite;
export type RunFacts = { lastRunAt: Date | null; lastOkAt: Date | null; lastDoneAt: Date | null; backoffUntil: Date | null };

/**
 * 최근 회차(startedAt 내림차순) → 판정 입력 네 칸(순수).
 *   lastRunAt    = 최신 행의 종료 시각(버킷 행은 단위마다 finished_at이 전진한다 — 라운드로빈의 "가장 오래 기다린").
 *   lastOkAt     = 가장 최근 성공 행(isOkRun — status 'ok' ∧ 종결, audit A33)의 **시작** 시각(화면 "마지막 성공").
 *                  다시 연 버킷 행(진행 중)은 성공이 아니다.
 *   lastDoneAt   = 가장 최근 "돈" 회차(isDoneRun — 성공 ∪ 처리 1건 이상 partial)의 시작 시각 — 주기 판정 기준(scheduler
 *                  periodicDue, 2026-10-25 후속 5). lastOkAt만 보던 동안 429 한 건으로 partial이 된 하루 주기 잡이 매시간 돌았다.
 *   backoffUntil = 회차 잡만 Task 3 jobBackoffUntil(partial·blocked 규칙 한 벌). 한 단위 잡은 null —
 *                  단위 실패는 러너의 단위 억제 몫이고(§3), 버킷 행의 failed가 잡 전체를 멈추면 안 된다.
 *   retryPartial = JOB_META.retryPartial(S2 수확 — 2026-12-02): 부분 회차를 "돌았다"로 치지 않는다 — lastDoneAt = 마지막 ok, 그 사이 대기는
 *                  하루 안 부분 회차 수만큼 두 배(jobBackoffUntil). 그날 못 받은 것을 그날 다시 받는다.
 */
export function runFactsOf(rows: readonly RunFactRow[], roundRows: boolean, retryPartial = false): RunFacts {
  const newest = rows[0];
  const lastRunAt = newest ? (newest.finishedAt ?? newest.startedAt) : null;
  const lastOkAt = rows.find(isOkRun)?.startedAt ?? null;
  const lastDoneAt = rows.find(retryPartial ? isOkRun : isDoneRun)?.startedAt ?? null;
  return { lastRunAt, lastOkAt, lastDoneAt, backoffUntil: roundRows ? jobBackoffUntil(rows, { retryPartial }) : null };
}

async function loadRunRows(db: Db, jobId: JobId): Promise<RunFactRow[]> {
  return db
    // summary — blocked의 원인(한도 / 공급자 아닌 막힘 B4)·S2 429 회로(circuit)를 백오프가 가른다(backoff.ts).
    // unitCount — partial이 "돌았다"인가(isDoneRun — 처리 1건 이상).
    .select({
      startedAt: jobRuns.startedAt, finishedAt: jobRuns.finishedAt, status: jobRuns.status, summary: jobRuns.summary,
      unitCount: jobRuns.unitCount,
    })
    .from(jobRuns)
    .where(eq(jobRuns.job, jobId))
    .orderBy(desc(jobRuns.startedAt))
    .limit(RUN_FACT_ROWS);
}

/** 그 잡의 판정 입력 세 칸을 DB에서(판정 R39 — 화면도 이것을 부른다: `loadRunFacts(db, id, isRoundJob(JOB_REGISTRY[id]))`).
 *  버킷 잡은 backoffUntil이 늘 null이다 — 화면의 백오프 칸은 "—"(단위 억제는 데몬 메모리라 화면이 모른다). */
export async function loadRunFacts(db: Db, jobId: JobId, roundJob: boolean): Promise<RunFacts> {
  return runFactsOf(await loadRunRows(db, jobId), roundJob, JOB_META[jobId].retryPartial === true);
}

/** hasWork 전용 ctx의 손잡이 — 셈은 DB만 본다. 부르면 크게 죽어 배선 고장이 드러나게 한다. */
const NO_LLM: CallLlm = async () => { throw new Error("hasWork는 LLM을 부르지 않는다(판정 입력은 DB 셈뿐)"); };
const NO_EMBED: JobCtx["embed"] = async () => { throw new Error("hasWork는 임베딩을 부르지 않는다"); };

/** 입력 조립이 레지스트리에서 쓰는 것 — hasWork와 "회차 잡인가"(runRound 유무 — Task 4 디스패치 규약). */
export type InputRegistry = Record<JobId, Pick<JobDef, "hasWork" | "runRound">>;

export type BuildInputOpts = {
  now?: Date;
  /** `--job <id>` — 그 잡 하나만 싣는다. */
  only?: JobId | null;
  /** 테스트 주입용. 생략하면 JOB_REGISTRY를 **지연 import**한다(러너 모듈 그래프를 끌어오지 않는 소비자를 위해). */
  registry?: InputRegistry;
  log?: (msg: string) => void;
};

/**
 * 판정 R8 문턱 — 비싼 hasWork를 부를 가치가 있나. 판정을 두 벌 적는 것이 아니라 **셈을 건너뛰는** 자리다:
 * 여기서 0을 줘도 Task 3 jobVerdict는 창·상한·주기를 no_work보다 먼저 보므로 오독이 없다.
 * immediate는 늘 센다(SQL count라 싸고 화면 "백로그 N"의 재료다).
 */
function worthCounting(
  j: Pick<JobState, "meta" | "policy" | "manual" | "lastOkAt" | "lastDoneAt" | "rateRemaining">, inWin: boolean, now: Date,
): boolean {
  if (j.manual) return true;
  if (!j.policy.enabled) return false;
  if (j.meta.mode === "periodic") return periodicDue(j, now); // 도래 규칙은 scheduler 한 벌
  if (j.meta.mode === "batch") return (!j.meta.usesWindow || inWin) && j.rateRemaining > 0;
  return true;
}

export async function buildSchedulerInput(
  db: Db, mem: DaemonMemory, opts: BuildInputOpts = {},
): Promise<SchedulerInput> {
  const now = opts.now ?? new Date();
  const log = opts.log ?? (() => {});
  const registry: InputRegistry = opts.registry ?? (await import("@/jobs/registry")).JOB_REGISTRY;
  // 신호는 꺼내며 비운다. run:<id>는 수동 표지로 옮겨 **소비될 때까지** 산다(NOTIFY는 한 번뿐이다).
  const signals = mem.signals.splice(0);
  for (const s of signals) {
    if (s.kind === "run") mem.manual.add(s.jobId);
    // 사람이 [재개]를 눌렀다 = "지금 다시 해 보라" — 모든 잡의 단위 억제를 비운다(종전 resume 규율 · Task 4 규약).
    if (s.kind === "resume") clearUnitCooldowns();
  }
  // 전역 행은 한 번만 읽어 잡 정책 해석에 넘긴다(최종 리뷰 m4) — 병렬 두 호출이면 loadJobPolicies가 같은 행을 또 읽고,
  // 그 사이 저장이 끼면 판정의 llm과 잡 정책이 서로 다른 전역 스냅샷에서 풀린다.
  // 잡 행도 한 번만 읽어 잡 정책과 호출 종류 정책을 **같은 행**에서 푼다 — 판정(jobVerdict)이 잡 단위 공급자와 그 잡이 부르는 종류의 공급자를 같은 스냅샷으로 본다. 종류 행은 작은 질의 하나가 더 든다.
  // 종류 정책이 판정에 닿는다: 잡이 부르는 종류 하나라도 쓸 공급자가 없으면 그 잡을 세운다(scheduler blockingProvider). 같은 값을 hasWork 컨텍스트의 필수 칸(JobCtx.callPolicies)에도 싣는다 — hasWork는 읽지 않는다.
  const llm = await loadLlmPolicy(db);
  const jobRows = await loadJobPolicyRows(db);
  const policies = resolveJobPolicies(llm, jobRows);
  const callPolicies = resolveCallPolicies(llm, jobRows, await loadKindPolicyRows(db), installedRecommendations()); // agy가 없는 설치본은 추천 주 공급자 agy를 쓰지 않는다(§13.3)
  const inWin = inWindow(llm.windowStartHour, llm.windowEndHour, now.getHours());
  const ids: readonly JobId[] = opts.only ? [opts.only] : JOB_IDS;
  const jobs = await Promise.all(ids.map(async (id): Promise<JobState> => {
    const meta = JOB_META[id];
    const policy = policies[id];
    const manual = policy.manualRequestedAt != null || mem.manual.has(id);
    const facts = await loadRunFacts(db, id, isRoundJob(registry[id]));
    const rateRemaining = rateRemainingOf(mem, id, policy.perHour, now);
    const base = { id, policy, meta, manual, rateRemaining, ...facts };
    let hasWork = 0;
    if (worthCounting(base, inWin, now)) {
      const cacheable = !meta.cheapBacklog; // 비싼 셈만 캐시(N1) — 싼 SQL count 잡은 상시
      const cached = cacheable ? mem.work.get(id) : undefined;
      if (workCacheFresh(cached, signals.length > 0, now)) {
        hasWork = cached.value;
      } else {
        try {
          const n = await registry[id].hasWork({
            db, policy, llm, callLlm: NO_LLM, callPolicies, embed: NO_EMBED, log, shouldStop: () => false, manual, rateRemaining,
          });
          hasWork = Number.isFinite(n) && n > 0 ? n : 0;
          if (cacheable) mem.work.set(id, { value: hasWork, at: now });
        } catch (e) {
          mem.work.delete(id); // 실패한 셈은 기억하지 않는다 — 다음 조립이 다시 센다
          log(`잡 ${meta.label} — 할 일 세기 실패(이번 판정은 0으로 본다): ${formatRunError(e)}`);
        }
      }
    }
    return { ...base, hasWork };
  }));
  return {
    jobs, now, inWindow: inWin,
    paused: providerPauses(llm),
    callPolicies,
    dailyRemaining: mem.daily.remaining(now, llm.dailyCap),
    signals,
  };
}

/** 수동 요청 소비(판정 R14) — 선택 즉시·실행 전에 DB·메모리 표지와 그 잡의 단위 억제를 함께 내린다
 *  (실행이 실패해도 재소비 없음. 실행 중에 새로 눌린 요청은 이 뒤의 표지라 살아남는다). */
export async function consumeManual(db: Db, mem: DaemonMemory, jobId: JobId): Promise<void> {
  mem.manual.delete(jobId);
  clearUnitCooldowns(jobId);
  await clearManual(db, jobId);
}

/** 걸음 하나의 집행 — 끝낸 단위 수만큼 그 잡의 링에(링이 없으면 무동작), 공급자 잡의 LLM 호출 수(결과 counters의
 *  llmCallsOf — loop.ts가 계산)는 일일 카운터에. 그 잡의 hasWork 캐시는 지운다(돈 뒤엔 다시 센다 — M2 (a)). */
export function noteStep(
  mem: DaemonMemory, jobId: JobId, step: { units: number; calls: number }, now: Date,
): void {
  mem.work.delete(jobId);
  const ring = mem.rate.get(jobId);
  if (ring) {
    const n = Math.min(Math.max(step.units, 0), ring.perHour); // 링 길이를 넘는 기록은 어차피 덮어쓴다
    for (let i = 0; i < n; i++) ring.record(now);
  }
  if (JOB_META[jobId].usesProvider && step.calls > 0) mem.daily.add(now, step.calls);
}

/** 기동 때 오늘의 LLM 호출 수를 일일 카운터에 되살린다. 반환 = 되살린 수. 셈은 run-record todayLlmCalls 한 벌
 *  (usesProvider 잡 행의 llmClaude+llmCodex+llmAgy — 화면의 "오늘 호출"과 같은 정의, 판정 R35). */
export async function seedDailyCounter(db: Db, mem: DaemonMemory, now: Date = new Date()): Promise<number> {
  const n = await todayLlmCalls(db, now);
  if (n > 0) mem.daily.add(now, n);
  return n;
}
