/**
 * 잡 스케줄러 판정(순수) — "지금 어느 잡의 한 단위를 돌릴까"(실행 구조 리뉴얼 스펙 §3).
 *
 * 종전 판정은 우선순위 사다리였다: 백로그가 있으면 틱을 노트가 가져가 그 시간의 배치·큐레이션이 통째로
 * 건너뛰어졌다(§1 굶김 경로). 여기서는 사다리 대신 **후보 집합 + 가장 오래 기다린 잡**이다. 데몬은 한 번에
 * 한 단위만 돌리고 다시 묻는다 — 그래서 백로그 100편이 있어도 배치 잡의 차례가 한 단위마다 돌아온다.
 *
 * pickNextJob 규칙:
 *   1. 수동 요청(`run:<id>` 신호 또는 job_policy.manual_requested_at 표지)은 조건을 무시하고 최우선이다 —
 *      꺼짐·창·상한·주기·백오프·일일 총량·일감 0 모두 무시. 존중하는 것은 **공급자 정지** 하나다: 한도는
 *      "지금은 아무도 못 답한다"라 버튼도 못 넘는다. 호출부(T6) 의무: 수동으로 뽑힌 잡을 돌린 **직후**
 *      clearManual + 모인 run: 신호 소비 — 안 하면 같은 잡이 영원히 최우선이다(일감 0이어도 뽑히므로).
 *   2. 그 밖의 후보 = jobVerdict가 "ready"인 잡. 판정 순서(처음 걸린 사유가 답):
 *      꺼짐 → 공급자 정지 → 일일 총량 → 백오프 → 창 → 시간당 상한(즉시·배치)/주기(주기) → 일감.
 *   3. 후보 중 lastRunAt 오름차순(null = 한 번도 안 돈 잡이 먼저), 동률은 JOB_ORDER(화면 순서).
 *
 * 공급자 정지와 폴백: 잡의 유효 공급자가 정지돼도 폴백이 켜져 있고 폴백 공급자가 살아 있으면 그 잡은 돈다
 * (routeProvider가 답할 공급자를 고른다 — T6은 이 답을 그 호출의 주 공급자로 삼는다). 폴백의 목적이
 * "주 공급자가 막혀도 큐가 서지 않게"이기 때문이다. 둘 다 정지면 usesProvider 잡만 서고
 * 수확 잡은 계속 돈다. 정지 시각이 지나면 판정이 스스로 통과한다(자동 재개 — 경계 포함).
 * 호출 종류 단위(호출 종류 설계 §5): 잡이 부르는 종류(JOB_META[id].kinds)가 잡과 다른 공급자를 고를 수 있다(종류 칸 · 집 잡이 다른 잡 — 정리 노트 잡이 이어 붙이는 연결 제안).
 * 그 종류 하나라도 쓸 공급자를 못 얻으면(routeKindProvider null) 잡도 선다 — 안 서면 데몬이 이 잡을 되풀이해 골라 막힌 단위만 쌓는다(blockingProvider 한 벌 — 판정·수동 허용·화면·수동 요청 경고가 같이 읽는다).
 *
 * 창은 모드가 아니라 메타의 usesWindow로 건다 — 큐레이션(주기·창 준수)과 배치 잡이 같은 규칙을 쓴다.
 * 시간당 상한은 즉시·배치 잡 모두에 건다: 즉시 잡이 무시하는 것은 창(D9)이지 예산이 아니다
 * (note·suggest의 perHour 20이 그 자리). 주기 잡은 주기가 곧 예산이라 상한을 보지 않는다.
 *
 * 순수인 이유: 상주 데몬(scripts/note-run.ts)은 import하면 프로세스가 도는 파일이라 테스트가 못 닿는다.
 * 입력(JobState)을 DB·메모리에서 긁어 오는 일은 T6 buildSchedulerInput의 몫이고, 여기엔 시각 읽기·타이머·
 * DB가 없다(now도 주입). 런타임 import는 순수 상수 모듈(registry-meta) 하나뿐이라 클라 번들에 실려도 된다.
 */
import type { LlmProvider } from "@/db/schema";
import type { CallKindId } from "@/jobs/call-kind-ids";
import type { JobId } from "@/jobs/ids";
import { JOB_ORDER, type JobMeta } from "@/jobs/registry-meta";
import type { EffectiveCallPolicy, EffectiveJobPolicy } from "@/jobs/policy";
import type { Signal } from "@/jobs/signals";

const DAY_MS = 86_400_000;

export type JobState = {
  id: JobId;
  policy: EffectiveJobPolicy;
  meta: JobMeta;
  /** 지금 처리 가능한 단위 수(JobDef.hasWork). 0이면 돌리지 않는다 — 잡 사이 순서 의존의 대체(§2). */
  hasWork: number;
  /** 마지막으로 한 단위(주기 잡은 한 회차)를 **끝낸** 시각 — 성공·실패·blocked 무관. 라운드로빈의 열쇠라
   *  데몬 메모리 값이 정본이다(기동 직후엔 job_runs 최신 행으로 시드 — T6). */
  lastRunAt: Date | null;
  /** 마지막 status='ok' 회차의 시각 — 화면 "마지막 성공"용. 주기 판정은 lastDoneAt을 먼저 본다. */
  lastOkAt: Date | null;
  /** 마지막으로 "돌았다"고 칠 회차의 시작 시각 = 종결된 ok ∪ 처리 1건 이상인 partial(job-runs isDoneRun — 2026-10-25 후속 5).
   *  주기 판정의 기준이다. 비어 있으면(테스트·옛 조립) lastOkAt으로 폴백한다. 종전에는 lastOkAt만 봐서 429 한 건으로
   *  partial이 된 s2·authors(주기 1일)가 lastOkAt을 못 움직여 매시간 "도래"였다(10-22~ 매시간 회차). */
  lastDoneAt?: Date | null;
  /** 잡 백오프 만료(backoff.ts jobBackoffUntil) — 주기 잡만 채운다. 즉시·배치 잡의 단위 실패는
   *  failure-cooldown(단위 id 키)이 받으므로 여기는 null이다. */
  backoffUntil: Date | null;
  /** RateWindow.remaining(now) — 즉시·배치 잡에만 쓴다(주기 잡은 무시). */
  rateRemaining: number;
  /** job_policy.manual_requested_at이 서 있다(NOTIFY 유실 대비 표지). */
  manual: boolean;
};

/** llm_policy.paused_<provider>_until. null = 정지 아님 · 미래 = 정지 중 · 지금/과거 = 자동 재개. */
/** 공급자마다의 정지 시각(policy.ts providerPauses가 llm_policy에서 만든다 — null = 정지 아님). */
export type ProviderPause = Record<LlmProvider, Date | null>;

export type SchedulerInput = {
  jobs: JobState[];
  now: Date;
  /** 전역 조용한 시간 창 안인가 = inWindow(window_start_hour, window_end_hour, now.getHours()). */
  inWindow: boolean;
  paused: ProviderPause;
  /** 호출 종류 열네 개의 유효 호출 정책(policy.ts resolveCallPolicy — 종류 칸 → 집 잡 칸 → 추천표 → 전역 칸, **정지를 걸기 전** 값). 잡 판정이 그 잡이 부르는 종류(JOB_META[id].kinds)를
   *  읽어 하나라도 쓸 공급자가 없으면 잡을 세운다(blockingProvider) — 잡 단위 공급자(JobState.policy)만 보면 종류가 다른 공급자를 고른 잡을 놓친다. 입력 조립(state.ts)이 잡 행 · 종류 행으로 푼다. */
  callPolicies: Record<CallKindId, EffectiveCallPolicy>;
  /** 일일 총량 남은 양(dailyCounter.remaining). null = 총량 없음. usesProvider 잡에만 적용한다. */
  dailyRemaining: number | null;
  /** 지난 판정 이후 모인 신호. 판정에 쓰는 것은 run:<id>뿐 — 나머지는 "다시 판정하라"는 깨우기다. */
  signals: Signal[];
};

/** 잡이 지금 왜 안 도는가(또는 돌 수 있는가) — 화면 상태 열(T7)이 같은 답을 쓴다. */
export type JobVerdict =
  | "ready" | "off" | "paused" | "daily_cap" | "backoff" | "window" | "rate" | "not_due" | "no_work";

/** 시간 창 안인지(로컬 시, start 포함·end 제외). start==end면 하루 종일(스펙 §4 기본 0·0).
 *  구 노트 정책 모듈에서 이사했다(규칙 한 벌 — 그 파일은 Task 10에서 지워졌다). */
export function inWindow(startHour: number, endHour: number, hour: number): boolean {
  if (startHour === endHour) return true; // 하루 종일
  if (startHour < endHour) return hour >= startHour && hour < endHour;
  return hour >= startHour || hour < endHour; // 자정 넘김(예: 22~6)
}

/** 정지 중인가 — until이 **지금보다 뒤**일 때만. 정확히 그 시각이면 재개(자동 재개의 경계). */
export function isPaused(until: Date | null, now: Date): boolean {
  return until != null && until.getTime() > now.getTime();
}

/**
 * 이 잡의 LLM 호출을 받을 공급자 — 주 공급자가 살아 있으면 주, 막혔으면 폴백 공급자(있을 때만), 둘 다
 * 막혔으면 null(= 정지). 폴백 공급자는 정책 해석(policy.ts resolveJobPolicy)이 이미 푼 `fallbackProvider`
 * 칸이 원천이다(non-null = 폴백 켬) — 폴백 공급자 계산을 여기서 다시 적지 않는다(규칙 한 벌).
 */
export function routeProvider(
  policy: Pick<EffectiveJobPolicy, "provider" | "fallbackProvider">,
  paused: ProviderPause,
  now: Date,
): LlmProvider | null {
  if (!isPaused(paused[policy.provider], now)) return policy.provider;
  const fb = policy.fallbackProvider;
  return fb != null && !isPaused(paused[fb], now) ? fb : null;
}

/**
 * 호출 종류 하나가 지금 받을 공급자 — routeProvider와 같은 판정에 그 종류의 주 공급자·폴백 공급자(policy.ts resolveCallPolicy가 푼 값)를 넣는다. null = 쓸 공급자가 없다.
 * loop.ts routedCallPolicy(호출이 실제로 갈 칸)와 아래 blockingProvider(잡 판정)가 이 한 답을 읽는다 — 두 벌이면 잡은 돌라는데 호출은 막히는(또는 그 반대) 날이 온다.
 */
export function routeKindProvider(
  p: Pick<EffectiveCallPolicy, "primary" | "fallback">, paused: ProviderPause, now: Date,
): LlmProvider | null {
  return routeProvider({ provider: p.primary.provider, fallbackProvider: p.fallback?.provider ?? null }, paused, now);
}

/**
 * 이 잡을 지금 막는 정지 공급자 — 없으면 null(공급자를 안 쓰는 잡·종류가 없는 잡 포함). 둘이 있다:
 *  ① 잡 단위 — 잡의 공급자(routeProvider)가 정지이고 폴백도 못 받는다 → 그 공급자.
 *  ② 호출 종류 단위(호출 종류 설계 §5 "멈춤 경로") — 잡이 부르는 종류(JOB_META[id].kinds) 가운데 쓸 공급자가 없는(routeKindProvider null) 것이 하나라도 있다 → 처음 걸린 종류의 주 공급자.
 *    종류 칸이 주 공급자를 다른 공급자로 옮겼거나(llm_kind_policy) 이어 붙이는 종류의 집 잡이 다른 잡이라(정리 노트 잡의 연결 제안 = 연결 제안 잡의 칸) 잡 단위 공급자는 살아 있는데 종류만 막힐 수 있다.
 *    종류마다 주 · 폴백 공급자가 다를 수 있어(추천표 — agy 종류는 agy · 폴백 codex, 잡 단위는 전역 codex · 폴백 claude) 잡 단위는 살아 있는데 종류만 막히는 일이 운영 모양에서도 있다(agy · codex가 함께 정지).
 * 막힌 종류의 잡을 세우지 않으면 데몬이 그 잡을 되풀이해 고르고(막힌 단위는 시간당 상한도 안 태운다) 단위마다 행·로그를 쓴다 — 정지가 끝날 때까지 30초 안전망마다 한 판 50걸음.
 * 풀림은 판정이 매번 현재 정지로 다시 정한다: 그 잡의 종류가 **모두** 받을 공급자를 얻는 첫 판정에 통과한다(정지가 끝난 시각이면 재개 — isPaused의 경계).
 * jobVerdict "paused"·수동 허용(manualAllowed)·화면의 "막힘"(view.ts)·수동 요청 경고(manual-request.ts providerPausedFor)가 이 한 답을 읽는다.
 */
export function blockingProvider(
  job: Pick<JobState, "policy" | "meta">, callPolicies: Record<CallKindId, EffectiveCallPolicy>, paused: ProviderPause, now: Date,
): LlmProvider | null {
  if (!job.meta.usesProvider) return null;
  if (routeProvider(job.policy, paused, now) == null) return job.policy.provider;
  for (const kind of job.meta.kinds ?? []) {
    if (routeKindProvider(callPolicies[kind], paused, now) == null) return callPolicies[kind].primary.provider;
  }
  return null;
}

/** 주기 도래 — 마지막으로 돈 회차(lastDoneAt — 없으면 lastOkAt) + 간격 ≤ now(경계 포함: "이제 돌릴까"는 제때여야 한다).
 *  처리 0건 partial(전부 실패)은 "돌았다"가 아니라 곧바로 도래한다 — 그 대기는 백오프(backoff.ts — partial 1단계·S2 429 회로)가 건다.
 *  간격은 잡별 덮어쓰기 → 메타 기본값 순. 둘 다 없으면(주기 잡 선언 누락) 돌리지 않는다 — 무한 반복보다 멈춤이 안전하다.
 *  export 이유: 입력 조립(state.ts worthCounting)의 hasWork 문턱이 같은 규칙을 다시 적지 않게(한 벌). */
export function periodicDue(job: Pick<JobState, "policy" | "meta" | "lastOkAt" | "lastDoneAt">, now: Date): boolean {
  const days = job.policy.intervalDays ?? job.meta.defaults.intervalDays ?? null;
  if (days == null) return false;
  const at = job.lastDoneAt ?? job.lastOkAt;
  if (at == null) return true;
  return at.getTime() + days * DAY_MS <= now.getTime();
}

export function jobVerdict(job: JobState, s: SchedulerInput): JobVerdict {
  if (!job.policy.enabled) return "off";
  if (job.meta.usesProvider) {
    if (blockingProvider(job, s.callPolicies, s.paused, s.now) != null) return "paused"; // 잡 단위 공급자 ∨ 이 잡이 부르는 종류 하나라도
    if (s.dailyRemaining != null && s.dailyRemaining <= 0) return "daily_cap";
  }
  if (isPaused(job.backoffUntil, s.now)) return "backoff"; // 정지와 같은 경계 — 정확히 그 시각이면 풀린다
  if (job.meta.usesWindow && !s.inWindow) return "window";
  if (job.meta.mode === "periodic") {
    if (!periodicDue(job, s.now)) return "not_due";
  } else if (job.rateRemaining <= 0) {
    return "rate";
  }
  return job.hasWork > 0 ? "ready" : "no_work";
}

/** JOB_ORDER 안 자리. 목록에 없는 id는 맨 뒤(레지스트리 누락이 판정을 죽이지 않게 — 전수는 테스트가 핀). */
function orderIndex(id: JobId): number {
  const i = JOB_ORDER.indexOf(id);
  return i < 0 ? Number.MAX_SAFE_INTEGER : i;
}

/** a가 b보다 오래 기다렸나 — lastRunAt 오름차순(null 먼저), 동률은 JOB_ORDER. */
function waitsLonger(a: JobState, b: JobState): boolean {
  const ta = a.lastRunAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  const tb = b.lastRunAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  if (ta !== tb) return ta < tb;
  return orderIndex(a.id) < orderIndex(b.id);
}

function longestWaiting(jobs: readonly JobState[]): JobState | null {
  let best: JobState | null = null;
  for (const j of jobs) if (best == null || waitsLonger(j, best)) best = j;
  return best;
}

/** 수동이 넘지 못하는 유일한 벽 — 공급자 정지(폴백 경로까지 막힌 경우 · 이 잡이 부르는 종류 하나라도 쓸 공급자가 없는 경우 — blockingProvider 한 벌). */
function manualAllowed(job: JobState, s: SchedulerInput): boolean {
  return blockingProvider(job, s.callPolicies, s.paused, s.now) == null;
}

export function pickNextJob(s: SchedulerInput): { jobId: JobId; manual: boolean } | null {
  const asked = new Set<JobId>();
  for (const sig of s.signals) if (sig.kind === "run") asked.add(sig.jobId);
  const manual = longestWaiting(s.jobs.filter((j) => (j.manual || asked.has(j.id)) && manualAllowed(j, s)));
  if (manual != null) return { jobId: manual.id, manual: true };
  const ready = longestWaiting(s.jobs.filter((j) => jobVerdict(j, s) === "ready"));
  return ready == null ? null : { jobId: ready.id, manual: false };
}
