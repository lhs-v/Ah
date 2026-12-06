/**
 * 데몬 한 걸음(실행 구조 리뉴얼 §3 · Task 7) — 입력 조립 → pickNextJob → 행 열기 → 실행(runOne 1단위 |
 * runRound 1회차) → 행 닫기 → 한도면 그 공급자 정지. 데몬(pump)과 `--once`가 같은 걸음을 반복한다(drainSteps).
 *
 * 왜 "한 번에 한 단위"인가: 종전 데몬은 신호를 꺼내며 비운 뒤 우선순위 사다리로 판정해, 노트 백로그가
 * 있는 동안 틱을 노트가 가져가 배치·큐레이션이 그 시간 통째로 굶었다(§1 실측). 한 단위마다 다시 판정하면
 * "가장 오래 기다린 잡"이 차례를 얻는다(라운드로빈 — 규칙은 Task 3 pickNextJob 한 벌).
 *
 * 왜 행을 실행 **전에** 여나(판정 R38): 회차는 좌초 추적(열린 채 죽으면 기동 복구가 aborted → 백오프 재료),
 * 버킷은 "진행 중" 표시(`finished_at IS NULL ∧ job` — 화면·저자/기관 상세가 같은 술어를 쓴다). 그래서 실행
 * 배선이 던져도 연 행은 failed로 닫는다 — 열린 채 두면 다음 기동까지 "진행 중"이 거짓으로 남는다.
 *
 * 호출 수(판정 R35): 러너 결과 counters의 llmClaude+llmCodex(run-record llmCallsOf)가 유일 원천이다. 여기서
 * 호출기를 감싸 따로 세지 않는다 — 두 원천을 기록에 더하면 요약·일일 시드가 2배가 된다.
 *
 * 단위 partial(착지했지만 곁일 일부 실패 — verify의 auto 버킷)은 실패도 한도도 아니다: 링 1칸을 쓰고
 * 정지를 걸지 않는다. 버킷 status 합류 규칙은 run-record bucketStatus 한 벌.
 *
 * 정지는 두 갈래다: 한도(결과·관찰의 limit)와 한도가 아닌 공급자 고장(서로 다른 단위의 연속 호출 실패 — advanceProviderStreaks).
 * 둘 다 같은 자리에서 같은 pause로 건다.
 *
 * 순수에 가깝게 둔 이유: 걸음의 **순서**(수동 소비는 행 열기 전, 행은 실행 전, 정지는 기록 뒤·다음 입력
 * 전)는 틀리면 조용히 망가진다. DB·호출기·타이머는 전부 LoopDeps로 주입받아 목으로 순서를 못박는다
 * (scripts/note-run.ts는 import하면 프로세스가 도는 파일이라 테스트가 못 닿는다).
 */
import { isLlmProvider, type LlmProvider } from "@/jobs/llm-vocab";
import { isJobId, JOB_IDS, type JobId, type JobRunStatus } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import { STATUS_VOCAB } from "@/jobs/status-vocab";
import { isPaused, routeKindProvider, type ProviderPause, type SchedulerInput } from "@/jobs/scheduler";
import {
  PROVIDER_PAUSE_UNKNOWN_RESET_MS, type CallSlotView, type EffectiveCallPolicy, type EffectiveJobPolicy, type LlmPolicy,
} from "@/jobs/policy";
import type { JobCtx, JobDef, RoundResult, UnitResult } from "@/jobs/runners/types";
import { llmCallsOf, type LimitHit, type OpenUnit, type RecordExtra } from "@/jobs/run-record";
import { asLimitError, ProviderPausedError, type LimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";
import type { NotedUnitFailure } from "@/jobs/runners/cooldown";

/** 걸음 상한(안전판) — 판정이 옳으면 닿지 않는다. 진척 없이 ok만 내는 배선 고장이 뜨겁게 돌지 않게. */
export const PUMP_STEP_CAP = 50;
export const ONCE_STEP_CAP = 500;
/** 러너가 예외로 끝나 단위 id를 모를 때의 자리표시("" = 빈손과 구별해야 기록에 남는다). */
const UNKNOWN_UNIT = "-";

/**
 * 공급자 라우팅(판정 R11·R6) — Task 3 routeProvider가 반대편을 답하면(주 공급자 정지 ∧ 폴백 ∧ 반대편 생존)
 * 주 칸을 그 공급자의 **전역** 칸(모델·effort)으로 바꾸고 폴백을 끈다. 잡 덮어쓰기는 원래 공급자에 대한
 * 선택이고, 정지 중인 원래 공급자로 되폴백해 매 단위 한 번씩 두드릴 이유가 없다. null(둘 다 정지)이면 그대로.
 * 폴백 칸(fallbackProvider·fallbackModel·fallbackEffort)은 펼친 그대로 두고 fallback만 끈다 — 호출 조립
 * (llm-call llmCallSpec)은 fallback=false면 폴백 칸을 보지 않는다.
 *
 * 주 공급자가 살아 있어도 **폴백 공급자가 정지**면 폴백을 닫는다(fallback=false·폴백 칸 셋 null — 최종 리뷰 M1):
 * 안 닫으면 주 호출이 한 번 죽을 때마다 llmCallSpec이 조립한 secondary가 정지 중인 공급자를 두드린다 — 정지는
 * "그 공급자를 부르지 않는다"는 뜻이라 주 경로든 폴백 경로든 같아야 한다. 정지 판정은 scheduler isPaused 한 벌.
 */
export function routedPolicy<P extends Pick<EffectiveJobPolicy, "provider" | "fallback" | "model" | "effort" | "fallbackProvider" | "fallbackModel" | "fallbackEffort">>(
  policy: P,
  llm: Pick<LlmPolicy, "claudeModel" | "claudeEffort" | "codexModel" | "codexEffort" | "pausedClaudeUntil" | "pausedCodexUntil">,
  routed: LlmProvider | null,
  now: Date,
): P {
  if (routed == null) return policy;
  if (routed === policy.provider) {
    const fb = policy.fallbackProvider;
    const fbUntil = fb === "claude" ? llm.pausedClaudeUntil : fb === "codex" ? llm.pausedCodexUntil : null;
    if (!policy.fallback || fb == null || !isPaused(fbUntil, now)) return policy;
    return { ...policy, fallback: false, fallbackProvider: null, fallbackModel: null, fallbackEffort: null };
  }
  return {
    ...policy, provider: routed, fallback: false,
    model: routed === "claude" ? llm.claudeModel : llm.codexModel,
    effort: routed === "claude" ? llm.claudeEffort : llm.codexEffort,
    escalation: null, // 바꿔 탄 공급자의 전역 칸으로 이미 돈다 — 다시 물을 큰 모델이 따로 없다(2026-11-26)
  };
}

/** 쓸 수 없는 추천 알림은 정책에 남은 칸의 것만 따라온다 — provider가 어느 칸의 추천인지 말한다(EffectiveCallPolicy.unusableRecommendation). */
function unusableOn(u: EffectiveCallPolicy["unusableRecommendation"], ...slots: CallSlotView[]): EffectiveCallPolicy["unusableRecommendation"] {
  return u != null && slots.some((s) => s.provider === u.provider) ? u : null;
}

/**
 * 호출 종류 하나의 정책에 공급자 정지를 건다(호출 종류 설계 §5 "멈춤 경로") — 위 routedPolicy의 종류판이다. 누가 답하나는 같은 판정 한 벌이 정한다
 * (scheduler routeKindProvider(= routeProvider에 그 종류의 주·폴백 공급자) · isPaused) — `paused`는 그 판정이 읽는 값 그대로다(`{ claude: llm.pausedClaudeUntil, codex: llm.pausedCodexUntil }`), now를 안 주면 지금.
 * routedPolicy와 다른 점 하나: 주 공급자가 정지면 **그 종류가 가진 폴백 칸**이 주가 된다(폴백 묶음은 사람이 골랐거나 추천표가 그 공급자 칸으로 정한 값이라,
 * 잡 단위처럼 반대편의 전역 칸으로 바꾸지 않는다).
 *  · 주 정지 · 폴백 공급자 생존 → 폴백 칸이 주, 폴백 없음, 큰 모델로 다시 없음(다시 물을 칸은 정지한 원래 공급자의 전역 칸이었다).
 *  · 주 생존 · 폴백 공급자 정지 → 폴백만 닫는다(routedPolicy 최종 리뷰 M1과 같은 이유 — 정지는 "그 공급자를 부르지 않는다"라 폴백 경로에도 걸린다).
 *  · 둘 다 정지(또는 주 정지 · 폴백 없음) → null = 쓸 공급자가 없다 — 잡 판정이 "정지"로 막는 갈래와 같다.
 * 아무것도 정지가 아니면 받은 정책 그대로(같은 객체)를 돌려준다.
 */
export function routedCallPolicy(p: EffectiveCallPolicy, paused: ProviderPause, now: Date = new Date()): EffectiveCallPolicy | null {
  const routed = routeKindProvider(p, paused, now);
  if (routed == null) return null;
  const fb = p.fallback;
  if (fb != null && routed === fb.provider) {
    return { ...p, primary: fb, fallback: null, escalation: null, unusableRecommendation: unusableOn(p.unusableRecommendation, fb) };
  }
  if (fb != null && isPaused(paused[fb.provider], now)) {
    return { ...p, fallback: null, unusableRecommendation: unusableOn(p.unusableRecommendation, p.primary) };
  }
  return p;
}

/**
 * 걸음 결과. limit = 이 걸음이 본 한도(blocked 결과의 것, 없으면 호출기 onLimit으로 관찰한 것 — executeJob이 승격).
 * alsoLimited = limit과 **다른 공급자**의 관찰 한도(주·폴백 둘 다 막혀 폴백 쪽이 던진 경우의 주 공급자 등) — 기록에는
 * 안 싣고(blocked 형상은 한 공급자) 정지만 건다.
 */
export type StepOutcome =
  | { kind: "unit"; result: UnitResult; limit: LimitHit | null; alsoLimited?: readonly LimitHit[]; providerEvents?: readonly ProviderCallEvent[]; unitFailures?: readonly NotedUnitFailure[] }
  | { kind: "round"; result: RoundResult; limit: LimitHit | null; alsoLimited?: readonly LimitHit[]; providerEvents?: readonly ProviderCallEvent[]; unitFailures?: readonly NotedUnitFailure[] };

// ── 한도가 아닌 공급자 고장의 회로 차단(2026-10-05) ───────────────────────────────────────────
// 공급자 정지는 한도(어휘·429)일 때만 걸렸다. 인증 만료(401)·CLI 고장·5xx는 단위 실패로만 처리돼, 큐의 다음 단위가 곧바로 같은 벽을
// 두드렸다(구 기록: 하루 511회 연속 실패). 서로 다른 단위가 같은 공급자에서 연속 PROVIDER_FAIL_STREAK회 호출 실패하면 그 공급자를
// "재개 시각을 모를 때"의 길이(PROVIDER_PAUSE_UNKNOWN_RESET_MS)만큼 정지한다 — 기존 정지 경로(화면 "막힘"·폴백 라우팅·1시간 뒤 탐침)를
// 그대로 탄다. 재료는 호출기의 onResult 관찰(llm-call.ts)이라 "LLM이 답했는데 못 읽음"(unparsed)·DB 실패는 여기 오지 않는다 —
// 그 호출은 성공(ok)으로 관찰돼 오히려 연속 수를 0으로 되돌린다.

/** 명령 1회의 결과(호출기 onResult) — ok = 본문이 있는 응답, !ok = 한도가 아닌 실패. */
export type ProviderCallEvent = { provider: LlmProvider; ok: boolean };

/** 서로 다른 단위가 연속 이만큼 실패하면 정지. 3인 이유: 1~2회는 그 단위의 문제(프롬프트·타임아웃)일 수 있고, 서로 다른 세 단위가
 *  잇달아 같은 공급자에서 죽으면 공급자 쪽 고장으로 본다 — 틀려도 비용은 1시간 정지 뒤 탐침 1회다. */
export const PROVIDER_FAIL_STREAK = 3;

/** 공급자별 연속 실패 기억. noted = 이 연속 구간의 걸음들이 표에 +1 한 단위 실패(B2 — 회로가 걸리면 되돌릴 목록). */
export type ProviderStreaks = ReadonlyMap<LlmProvider, { count: number; lastUnit: string | null; noted?: readonly NotedUnitFailure[] }>;

/**
 * 걸음 하나의 관찰로 공급자별 연속 실패 수를 전진시킨다(순수). 걸음 = 단위 하나라 걸음당 최대 +1이다:
 *   · 그 공급자의 **마지막** 관찰이 성공이면 0(성공 한 번이면 끊긴다).
 *   · 마지막 관찰이 실패면 +1 — 단, 직전에 센 단위와 같은 단위면 올리지 않는다(같은 단위의 재시도는 "서로 다른 단위"가 아니다).
 *   · 관찰이 없는 공급자는 그대로.
 * 연속 수가 PROVIDER_FAIL_STREAK에 닿은 공급자는 tripped로 내고 0으로 되돌린다(정지가 풀린 뒤 다시 처음부터 센다).
 *
 * undo(2026-10-19 잡 실패 조사 B2) — noted = 이 걸음이 표에 +1 한 단위 실패. 마지막 관찰이 실패인 공급자의 연속 구간에 쌓아 두었다가
 * (같은 단위의 재시도도 쌓는다 — 그 +1도 공급자가 고장 난 동안의 것이다), 그 공급자가 걸리면 구간 전체를 undo로 내고 비운다. 한 걸음이
 * 두 공급자 모두에서 실패했으면 같은 항목이 두 구간에 들어가므로, undo로 나간 항목은 다른 구간에서도 뺀다(두 번 되돌리지 않는다).
 * 성공 관찰은 그 공급자의 구간을 비운다(회로가 안 걸린 실패는 +1 그대로 — 단위 탓일 수 있다).
 */
export function advanceProviderStreaks(
  prev: ProviderStreaks, unitKey: string, events: readonly ProviderCallEvent[], noted: readonly NotedUnitFailure[] = [],
): { next: ProviderStreaks; tripped: LlmProvider[]; undo: NotedUnitFailure[] } {
  const last = new Map<LlmProvider, boolean>();
  for (const e of events) last.set(e.provider, e.ok);
  const next = new Map(prev);
  const tripped: LlmProvider[] = [];
  const undo = new Set<NotedUnitFailure>();
  for (const [provider, ok] of last) {
    if (ok) { next.set(provider, { count: 0, lastUnit: null, noted: [] }); continue; }
    const cur = prev.get(provider) ?? { count: 0, lastUnit: null };
    const acc = [...(cur.noted ?? []), ...noted];
    if (cur.lastUnit === unitKey) { next.set(provider, { ...cur, noted: acc }); continue; }
    const count = cur.count + 1;
    if (count >= PROVIDER_FAIL_STREAK) {
      tripped.push(provider);
      for (const n of acc) undo.add(n);
      next.set(provider, { count: 0, lastUnit: null, noted: [] });
    } else {
      next.set(provider, { count, lastUnit: unitKey, noted: acc });
    }
  }
  if (undo.size > 0) {
    for (const [provider, s] of next) {
      if (s.noted?.some((n) => undo.has(n))) next.set(provider, { ...s, noted: s.noted.filter((n) => !undo.has(n)) });
    }
  }
  return { next, tripped, undo: [...undo] };
}

/** 호출기 onResult 관찰 통 + 연속 실패 기억 — 프로세스당 하나(LimitObserver와 같은 수명). note()는 적기만 하고, 걸음이 take()로
 *  꺼내 StepOutcome.providerEvents에 싣고(executeJob), runLoopStep이 행을 닫은 뒤 step()으로 판정한다. */
export type ProviderBreaker = {
  note(e: ProviderCallEvent): void;
  take(): ProviderCallEvent[];
  /** 이 걸음의 관찰(+ 이 걸음의 단위 실패 +1)을 반영하고, 정지할 공급자와 되돌릴 단위 실패를 돌려준다. */
  step(unitKey: string, events: readonly ProviderCallEvent[], noted?: readonly NotedUnitFailure[]): { tripped: LlmProvider[]; undo: NotedUnitFailure[] };
};

export function createProviderBreaker(): ProviderBreaker {
  let seen: ProviderCallEvent[] = [];
  let streaks: ProviderStreaks = new Map();
  return {
    note: (e) => { seen.push(e); },
    take: () => { const out = seen; seen = []; return out; },
    step: (unitKey, events, noted = []) => {
      const r = advanceProviderStreaks(streaks, unitKey, events, noted);
      streaks = r.next;
      return { tripped: r.tripped, undo: r.undo };
    },
  };
}

/**
 * 호출기 onLimit 관찰 통(최종 리뷰 m1) — 폴백이 답해 호출이 **성공해도** 주 공급자의 한도는 createLlmCaller의 onLimit
 * 으로만 온다(러너 결과는 ok라 limit이 없다). 종전 데몬은 그 콜백에서 정지를 기다리지 않고 흘려(void) 보내, 다음 걸음의
 * 입력 조립이 정지 저장보다 먼저 llm_policy를 읽으면 막힌 주 공급자를 또 두드렸다. 이제 콜백은 여기 적기만 하고,
 * executeJob이 걸음 끝에 꺼내 StepOutcome.limit으로 승격하면 runLoopStep이 행을 닫은 뒤 **기다려서** 정지를 건다.
 * 프로세스당 하나(호출기와 수명이 같다). take()는 꺼내며 비운다.
 */
export type LimitObserver = { note(hit: LimitHit): void; take(): LimitHit[] };

export function createLimitObserver(): LimitObserver {
  let seen: LimitHit[] = [];
  return {
    note: (hit) => { seen.push(hit); },
    take: () => { const out = seen; seen = []; return out; },
  };
}

/** 관찰 한도를 결과에 합친다 — 결과가 이미 한도(blocked)면 그것이 기록의 limit이고, 아니면 가장 최근 관찰이 된다.
 *  나머지 공급자(같은 공급자는 한 번 — 최근 것)는 alsoLimited로 정지만 건다. */
function withObserved(o: StepOutcome, observed: readonly LimitHit[]): StepOutcome {
  if (observed.length === 0) return o;
  const latest = new Map<LlmProvider, LimitHit>();
  for (const h of observed) latest.set(h.provider, h);
  const limit = o.limit ?? observed[observed.length - 1];
  const alsoLimited = [...latest.values()].filter((h) => h.provider !== limit.provider);
  return { ...o, limit, ...(alsoLimited.length > 0 ? { alsoLimited } : {}) };
}

function asProvider(p: string | undefined, fallback: LlmProvider): LlmProvider {
  return isLlmProvider(p) ? p : fallback;
}

/** 값을 못 돌려받은 실행의 결과 — 연 행의 모양(회차/단위)에 맞춰 failed로 닫을 수 있게 한다. */
function failedOutcome(round: boolean, e: unknown): StepOutcome {
  const error = formatRunError(e);
  return round
    ? { kind: "round", result: { status: "failed", unitCount: 0, counters: {}, error }, limit: null }
    : { kind: "unit", result: { status: "failed", unitId: UNKNOWN_UNIT, counters: {}, error }, limit: null };
}

/** 러너가 잡지 못하고 올라온, 쓸 공급자가 이미 정지 중이라 부르지 않은 막힘(ProviderPausedError — kind-caller.ts) → blocked지만 **한도가 아니다**: limit을 만들지 않아 정지를 다시 쓰지 않는다
 *  (걸음 처음에 읽은 시각이라 그 사이의 [재개]·더 늦은 정지를 낡은 값으로 덮는다). 결과는 blocker "paused" + 사유 문장뿐이다(runners/common.ts blockedFields와 같은 모양). */
function pausedOutcome(round: boolean, e: LimitError): StepOutcome {
  return round
    ? { kind: "round", result: { status: "blocked", unitCount: 0, counters: {}, error: e.message, blocker: "paused" }, limit: null }
    : { kind: "unit", result: { status: "blocked", unitId: UNKNOWN_UNIT, counters: {}, error: e.message, blocker: "paused" }, limit: null };
}

/** 공급자 없는 잡의 blocked 사유(정규화 표지 — 로그·이력 grep용). */
export const NO_PROVIDER_BLOCKED = "공급자 없는 잡의 blocked";

/** 공급자 없는 잡의 blocked → failed(한도 사실·재설정 시각은 버린다, 원 사유는 뒤에 붙인다). */
function normalizeNoProviderBlocked(o: StepOutcome): StepOutcome {
  const orig = o.result.error;
  const error = orig ? `${NO_PROVIDER_BLOCKED} — ${orig}` : NO_PROVIDER_BLOCKED;
  if (o.kind === "round") {
    const { resetAt: _r, ...rest } = o.result;
    return { kind: "round", result: { ...rest, status: "failed", error }, limit: null };
  }
  const { resetAt: _r, ...rest } = o.result;
  return { kind: "unit", result: { ...rest, status: "failed", error }, limit: null };
}

/**
 * 레지스트리 한 번 호출 → 결과 정규화. 디스패치는 Task 4 규약: runRound가 있으면 회차(주기 잡), 없으면
 * runOne. 러너는 한도·실패를 값으로 돌려주는 계약이지만 여기서 한 번 더 받는다 — 한 잡의 예외가
 * 데몬 루프를 죽이면 30초 안전망에 기대게 되고 그 사이 모든 잡이 선다. LimitError는 blocked(실패 아님 — §3).
 * observed = 이 걸음 동안 호출기 onLimit이 본 한도(LimitObserver.take) — 결과에 승격한다(withObserved · m1).
 */
export async function executeJob(
  def: Pick<JobDef, "runOne" | "runRound">, ctx: JobCtx, observed: () => readonly LimitHit[] = () => [],
  providerEvents: () => readonly ProviderCallEvent[] = () => [],
  unitFailures: () => readonly NotedUnitFailure[] = () => [],
): Promise<StepOutcome> {
  const o = withObserved(await dispatchJob(def, ctx), observed());
  const events = providerEvents(); // 이 걸음 동안 호출기 onResult가 본 것(ProviderBreaker.take) — 판정은 runLoopStep
  const noted = unitFailures(); // 이 걸음에 표에 +1 한 단위 실패(cooldown takeNotedUnitFailures) — 회로가 걸리면 runLoopStep이 되돌린다(B2)
  return {
    ...o,
    ...(events.length > 0 ? { providerEvents: events } : {}),
    ...(noted.length > 0 ? { unitFailures: noted } : {}),
  };
}

async function dispatchJob(def: Pick<JobDef, "runOne" | "runRound">, ctx: JobCtx): Promise<StepOutcome> {
  const primary = ctx.policy.provider;
  // blocker(한도 아닌 막힘 — 임베딩 서버 등 B4 · 쓸 공급자가 이미 정지 중이라 부르지 않음)는 한도가 아니다: limit을 만들면 LLM 공급자를 (다시) 정지해 버린다.
  const limitOf = (r: { status: string; provider?: string; resetAt?: Date | null; blocker?: string }): LimitHit | null =>
    r.status === "blocked" && r.blocker == null ? { provider: asProvider(r.provider, primary), resetAt: r.resetAt ?? null } : null;
  if (def.runRound) {
    try {
      const r = await def.runRound(ctx);
      return { kind: "round", result: r, limit: limitOf(r) };
    } catch (e) {
      const lim = asLimitError(e);
      if (lim) {
        if (lim instanceof ProviderPausedError) return pausedOutcome(true, lim);
        return {
          kind: "round",
          result: { status: "blocked", unitCount: 0, counters: {}, provider: lim.provider, error: lim.message, resetAt: lim.resetAt },
          limit: { provider: lim.provider, resetAt: lim.resetAt },
        };
      }
      return failedOutcome(true, e);
    }
  }
  if (def.runOne) {
    try {
      const r = await def.runOne(ctx);
      return { kind: "unit", result: r, limit: limitOf(r) };
    } catch (e) {
      const lim = asLimitError(e);
      if (lim) {
        if (lim instanceof ProviderPausedError) return pausedOutcome(false, lim);
        return {
          kind: "unit",
          result: { status: "blocked", unitId: UNKNOWN_UNIT, counters: {}, provider: lim.provider, error: lim.message, resetAt: lim.resetAt },
          limit: { provider: lim.provider, resetAt: lim.resetAt },
        };
      }
      return failedOutcome(false, e);
    }
  }
  return failedOutcome(false, new Error("레지스트리 배선 누락 — runOne·runRound 없음"));
}

/** 걸음 한 줄 로그 — `잡 <label> — <상태> · …`(Task 7 로그 문구 규칙). 상태 말은 화면과 같은 STATUS_VOCAB. */
export function formatStepLine(jobId: JobId, o: StepOutcome, manual: boolean, pausedUntil: Date | null): string {
  const meta = JOB_META[jobId];
  const r = o.result;
  const parts: string[] = [STATUS_VOCAB[r.status].label];
  parts.push(o.kind === "unit" ? `${meta.unit} ${o.result.unitId}` : `처리 ${o.result.unitCount}`);
  const counters = Object.entries(r.counters)
    .filter(([, v]) => typeof v === "number" && v > 0)
    .map(([k, v]) => `${k} ${v}`);
  if (counters.length > 0) parts.push(counters.join("·"));
  if (r.provider) parts.push(r.model ? `${r.provider}:${r.model}` : r.provider);
  if (r.error && r.status !== "ok") parts.push(`사유 ${r.error.slice(0, 160)}`);
  if (manual) parts.push("수동");
  if (pausedUntil && o.limit) parts.push(`→ ${o.limit.provider} 정지 ~${pausedUntil.toISOString()}`);
  return `잡 ${meta.label} — ${parts.join(" · ")}`;
}

export type LoopDeps = {
  now: () => Date;
  buildInput: () => Promise<SchedulerInput>;
  pick: (s: SchedulerInput) => { jobId: JobId; manual: boolean } | null;
  /** 회차 잡인가(state.ts isRoundJob — Task 4 디스패치 규약과 같은 답이어야 한다). */
  roundJob: (jobId: JobId) => boolean;
  consumeManual: (jobId: JobId) => Promise<void>;
  /** 회차 행을 연다(좌초 추적) — 행 id. */
  openRound: (jobId: JobId) => Promise<string>;
  /** 버킷 행을 열거나 다시 연다(finished_at null — 진행 중, 판정 R38). */
  recordUnitStart: (jobId: JobId) => Promise<OpenUnit>;
  /** 1단위/1회차 실행. 호출기는 이 안에서 정책으로 닫는다 — 호출 수는 결과 counters가 싣는다(R35). */
  run: (jobId: JobId, manual: boolean) => Promise<StepOutcome>;
  /** 버킷 행에 누적하고 닫는다(빈손이면 되돌린다). */
  recordUnitEnd: (open: OpenUnit, u: UnitResult, extra: RecordExtra) => Promise<void>;
  closeRound: (runId: string, r: RoundResult, extra: RecordExtra) => Promise<void>;
  /** 링·일일 카운터 집행(state.ts noteStep). */
  afterStep: (jobId: JobId, step: { units: number; calls: number }, now: Date) => void;
  pause: (provider: LlmProvider, until: Date) => Promise<void>;
  /** 한도가 아닌 공급자 고장의 연속 실패 판정(createProviderBreaker — 프로세스당 하나). 없으면 회로 차단을 하지 않는다(테스트 조립). */
  breaker?: Pick<ProviderBreaker, "step">;
  /** 회로가 걸린 걸음에서 그 연속 구간의 단위 실패 +1을 되돌린다(cooldown undoUnitFailure — B2). 없으면 되돌리지 않는다(테스트 조립). */
  undoUnitFailures?: (items: readonly NotedUnitFailure[]) => Promise<void>;
  log: (msg: string) => void;
};

export type StepResult =
  | { kind: "idle" }
  | { kind: "empty"; jobId: JobId }
  | { kind: "ran"; jobId: JobId; manual: boolean; status: JobRunStatus };

/** 한 걸음. exclude = 이 판에서 빈손을 낸 잡(drainSteps가 채운다) — 판정 전에 후보에서 뺀다. */
export async function runLoopStep(d: LoopDeps, exclude: ReadonlySet<JobId> = new Set()): Promise<StepResult> {
  const input = await d.buildInput();
  const view = exclude.size === 0 ? input : { ...input, jobs: input.jobs.filter((j) => !exclude.has(j.id)) };
  const choice = d.pick(view);
  if (!choice) return { kind: "idle" };
  const { jobId, manual } = choice;
  const meta = JOB_META[jobId];
  const round = d.roundJob(jobId);
  if (manual) {
    // 판정 R14 — 선택 즉시·실행 전에 내린다. pickNextJob의 수동은 조건(일감 0 포함)을 무시하므로
    // 안 내리면 같은 잡이 영원히 최우선이다.
    await d.consumeManual(jobId);
    d.log(`수동 요청 소비 — ${meta.label}(창·주기·상한 무시 1${round ? "회차" : "단위"})`);
  }
  // 행은 실행 **전에** 연다(R38) — 회차 = 좌초 추적, 버킷 = "진행 중". 둘 다 finished_at null.
  const runId = round ? await d.openRound(jobId) : null;
  const open = round ? null : await d.recordUnitStart(jobId);
  const close = async (o: StepOutcome): Promise<void> => {
    const extra: RecordExtra = { limit: o.limit };
    if (o.kind === "round" && runId != null) await d.closeRound(runId, o.result, extra);
    else if (o.kind === "unit" && open != null) await d.recordUnitEnd(open, o.result, extra);
  };
  let outcome: StepOutcome;
  try {
    outcome = await d.run(jobId, manual);
  } catch (e) {
    // executeJob은 던지지 않지만 run 배선(정책 재독 등 DB)은 던질 수 있다 — 연 행을 failed로 닫는다.
    outcome = failedOutcome(round, e);
  }
  if (round !== (outcome.kind === "round")) {
    const msg = `잡 ${jobId}: 회차 잡=${round}인데 결과가 ${outcome.kind} — 레지스트리 배선 고장`;
    await close(failedOutcome(round, new Error(msg))); // 연 행은 닫고 죽는다(거짓 "진행 중" 방지)
    throw new Error(msg);
  }
  if (!meta.usesProvider && outcome.result.status === "blocked") {
    // 공급자를 안 쓰는 잡(수확 6종)은 공급자 한도로 막힐 수 없다 — blocked는 러너의 계약 위반이다.
    // limit을 합성하면 `limit:<전역 공급자>` 행이 생겨 화면이 공급자 정지 추정 재료로 오독한다 → failed로 정규화.
    outcome = normalizeNoProviderBlocked(outcome);
  }
  await close(outcome);
  const now = d.now();
  const calls = llmCallsOf(outcome.result.counters);
  if (outcome.kind === "unit" && outcome.result.unitId === "") {
    // 빈손(대상 없음 — 경합·억제, Task 4 규약 ②): 행은 recordUnitEnd가 되돌렸다. 링·로그 없음.
    d.afterStep(jobId, { units: 0, calls }, now);
    return { kind: "empty", jobId };
  }
  const status = outcome.result.status;
  // 링 집행: 단위 = ok·partial·failed면 1(blocked는 호출이 안 끝났다), 회차 = 처리한 수(runRound의 unitCount — curate는 calls · Task 4).
  const units = outcome.kind === "unit" ? (status === "blocked" ? 0 : 1) : outcome.result.unitCount;
  d.afterStep(jobId, { units, calls }, now);
  let pausedUntil: Date | null = null;
  if (outcome.limit && meta.usesProvider) {
    // 기다려서 건다 — 다음 걸음의 입력(llm_policy)이 이 정지를 봐야 같은 벽을 다시 두드리지 않는다. 폴백이 답한
    // 단위(결과 ok)의 주 공급자 한도도 executeJob이 limit으로 승격해 여기로 온다(m1 — 콜백 흘려보내기 폐지).
    pausedUntil = outcome.limit.resetAt ?? new Date(now.getTime() + PROVIDER_PAUSE_UNKNOWN_RESET_MS);
    await d.pause(outcome.limit.provider, pausedUntil);
  }
  const extraPauses: string[] = [];
  for (const hit of meta.usesProvider ? outcome.alsoLimited ?? [] : []) {
    const until = hit.resetAt ?? new Date(now.getTime() + PROVIDER_PAUSE_UNKNOWN_RESET_MS);
    await d.pause(hit.provider, until);
    extraPauses.push(`${hit.provider} 정지 ~${until.toISOString()}`);
  }
  const line = formatStepLine(jobId, outcome, manual, pausedUntil);
  d.log(extraPauses.length > 0 ? `${line} · → ${extraPauses.join(" · ")}` : line);
  // 한도가 아닌 공급자 고장 — 서로 다른 단위의 연속 실패가 상한에 닿으면 정지(한도 정지와 같은 자리: 기록 뒤·다음 입력 전, 기다려서).
  // 이 걸음이 한도로 이미 정지한 공급자는 다시 걸지 않는다(한도의 재설정 시각이 더 정확하다).
  if (meta.usesProvider && d.breaker) {
    const unitKey = outcome.kind === "unit" ? `${jobId}:${outcome.result.unitId}` : `${jobId}:round@${now.getTime()}`;
    const limited = new Set([outcome.limit?.provider, ...(outcome.alsoLimited ?? []).map((h) => h.provider)]);
    const { tripped, undo } = d.breaker.step(unitKey, outcome.providerEvents ?? [], outcome.unitFailures ?? []);
    for (const provider of tripped) {
      if (limited.has(provider)) continue;
      const until = new Date(now.getTime() + PROVIDER_PAUSE_UNKNOWN_RESET_MS);
      await d.pause(provider, until);
      d.log(`공급자 ${provider} 연속 실패 ${PROVIDER_FAIL_STREAK}회 — ${Math.round(PROVIDER_PAUSE_UNKNOWN_RESET_MS / 60_000)}분 정지(한도 아님 · ~${until.toISOString()})`);
    }
    // 회로가 걸릴 정도면 단위 탓이 아니다(B2) — 그 연속 구간에 단위들이 받은 +1을 되돌린다(포기 상한을 공급자 고장이 태우지 않게).
    if (undo.length > 0 && d.undoUnitFailures) {
      await d.undoUnitFailures(undo);
      d.log(`단위 실패 되돌림 ${undo.length}건 — 공급자 고장 구간(${undo.map((u) => `${u.job} ${u.unitId}`).join(" · ")})`);
    }
  }
  return { kind: "ran", jobId, manual, status };
}

/** 걸음 반복 — idle(고를 잡 없음)·종료 요청·걸음 상한 중 먼저 오는 것에서 멈춘다. 빈손 잡은 이 판의
 *  나머지에서 뺀다(기록이 없어 lastRunAt이 안 움직이면 라운드로빈이 같은 잡을 곧바로 또 고른다). */
export async function drainSteps(
  d: LoopDeps, o: { cap: number; shouldStop: () => boolean },
): Promise<{ steps: number; reason: "idle" | "stop" | "cap" }> {
  const exclude = new Set<JobId>();
  let steps = 0;
  for (;;) {
    if (o.shouldStop()) return { steps, reason: "stop" };
    if (steps >= o.cap) return { steps, reason: "cap" };
    const r = await runLoopStep(d, exclude);
    if (r.kind === "idle") return { steps, reason: "idle" };
    if (r.kind === "empty") exclude.add(r.jobId);
    steps += 1;
  }
}

export type RunnerArgs = { once: boolean; job: JobId | null };

/** 러너 인자 — `--once`·`--job <id>`(또는 `--job=<id>`)뿐. 그 밖은 거부한다: 예산·모델·공급자·창은 정책
 *  두 표(/status/jobs)가 정하고, 모르는 인자를 조용히 무시하면 오타가 "정책대로 돌았다"로 둔갑한다. */
export function parseRunnerArgs(argv: readonly string[]): RunnerArgs {
  const args = argv.slice(2);
  let once = false;
  let job: JobId | null = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--once") { once = true; continue; }
    if (a === "--job" || a.startsWith("--job=")) {
      const v = a === "--job" ? args[++i] : a.slice("--job=".length);
      if (!isJobId(v)) throw new Error(`--job 값이 잘못됐다: "${v ?? ""}" (${JOB_IDS.join("|")})`);
      job = v;
      continue;
    }
    throw new Error(`알 수 없는 인자 "${a}" — 러너는 --once·--job <id>만 받는다(예산·모델·공급자·창은 /status/jobs 정책이 정한다)`);
  }
  return { once, job };
}
