/**
 * /status/jobs 표 데이터 한 벌(실행 구조 리뉴얼 스펙 §5·§6) — GET /api/jobs/state와 화면 첫 렌더(Task 9)가 같은
 * 함수를 부른다(두 벌이면 30초 새로고침 뒤 표가 첫 렌더와 달라진다). 서버 모듈이다(JOB_REGISTRY import).
 *
 * 데몬의 판정 입력(state.ts buildSchedulerInput)과 따로 사는 이유: 그쪽은 **데몬 메모리**(시간당 링버퍼·일일
 * 카운터·신호·단위 억제)를 먹는데 웹 서버에는 그 메모리가 없다. 여기서는 DB로 재구성 가능한 사실만 보이고,
 * DB로 되는 판정은 **데몬과 같은 함수**를 부른다(두 벌이면 화면은 "백오프"인데 데몬은 도는 날이 온다):
 *   · 막힘 = scheduler blockingProvider != null — 데몬 판정과 같은 한 벌(R11 — 잡 단위 공급자는 폴백이 받으면 막힘 아님 · 잡이 부르는 호출 종류 하나라도 쓸 공급자가 없으면 막힘)
 *   · 백오프·마지막 성공 = Task 7 runFactsOf(최근 RUN_FACT_ROWS행, isRoundJob(def))(R39 — 회차 잡만 jobBackoffUntil;
 *     loadRunFacts와 같은 순수 함수·같은 행 수 — 잡 행의 "최근 5"와 한 질의에서 파생, 수정 라운드 1 m1)
 *   · 오늘 호출 = Task 7 todayLlmCalls(R35 — 데몬 기동 시드와 같은 정의)
 * 다음 "시각"은 주기 잡·백오프만, 즉시·배치 잡은 "백로그 N"이다(싼 잡만 — R40).
 * 시간당 상한 도달(rateResetAt)은 데몬의 링(메모리)을 못 보므로 job_runs에서 **근사 파생**한다(rateResetAtOf).
 *
 * Task 8 결정:
 *  ① 데몬 가동 = advisory lock NOTE_RUNNER_LOCK_KEY를 **누가 쥐고 있나**(pg_locks granted). 잠금은 세션에 붙어
 *     데몬 프로세스가 죽으면 커널이 푼다 — 가장 싼 "살아 있음"의 사실이다. alive와 lockHeld는 오늘도 같은
 *     사실이다(alive의 정의는 잠금 보유 그대로 — 맥박이 멎은 것은 tickStale이 따로 말한다).
 *  ② 데몬 칸(loadDaemonView — 브리프 B1)은 두 사실을 **따로** 싣는다:
 *     · 틱(tickAt·startedAt·tickStale) = daemon_heartbeat(0058 — src/jobs/heartbeat.ts). 데몬이 30초 안전망마다
 *       찍는 맥박이라 "살아서 판정하고 있다"를 답한다. 종전에는 별도 하트비트를 두지 않고 아래 최신 활동을 "마지막
 *       틱"이라 불렀는데, 한가한 데몬이 "14시간 전"으로 죽은 것처럼 읽혔고 매 회차 실패하는 잡은 띠에 드러나지
 *       않았다(09-27~ curate 연속 실패).
 *     · 마지막 작업(lastWork) = job_runs 전 행 중 coalesce(finished_at, started_at)가 가장 늦은 행의 시각·잡·상태.
 *       버킷 행은 시작 뒤 한 시간 동안 finished_at이 전진하므로 "최신 시작 행"이 아니라 최신 활동을 고른다. 데몬이
 *       가동 중이고 열린 행(finished_at null — 지금 도는 단위·회차)이 있으면 그 행의 활동은 **지금**이고 상태는
 *       running이다(수정 라운드 1 m2 — 다시 연 버킷 행의 started_at으로 떨어지면 최대 59분 과거로 튄다). 데몬이
 *       없으면 열린 행은 좌초라 started_at으로 세고 상태는 aborted다(③과 같은 규율 — 다음 기동이 그렇게 닫는다).
 *  ③ 진행 중 = finished_at null(R38 — Task 7은 단위 시작 때 버킷 행을, 회차 시작 전에 회차 행을 연다).
 *     데몬이 없으면 미완 행은 좌초일 뿐 "진행 중"이 아니다.
 *  ④ 정지 시각의 출처(estimated — R2·R37)는 pauseEstimated 도크.
 * 시각은 전부 ISO 문자열로 내린다 — JSON 응답과 서버 렌더가 같은 형상이어야 클라가 타입을 속이지 않는다(R17).
 * 이름·형상은 skeleton R18 정본(Task 9가 그대로 import한다).
 */
import { and, asc, desc, gte, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { CODEX_DEFAULT_MODEL, jobPolicy, jobRuns, NOTE_RUNNER_LOCK_KEY, type KindPolicyRow, type LlmProvider } from "@/db/schema";
import { recentRuns, type BlockedRunSummary, type JobRunRow } from "@/ops/job-runs";
import { cmpStr } from "@/lib/cmp";
import { CALL_KIND_IDS, type CallKindId } from "./call-kind-ids";
import { CALL_KINDS, type CallKindMeta } from "./call-kinds";
import { mergeKindTallies, readKindTallies, type KindTally, type KindTallies } from "./kind-tally";
import { defaultEffortOf, modelAlerts, readClaudeDefaults as readClaudeDefaultsFile, readCodexModelsCache as readCodexModelsCacheFile, slotChip, slotText, type CodexModelsCache, type ModelAlert } from "./model-watch";
import { RECOMMENDATIONS, recommendationFor, type ModelRecommendations } from "./model-recommendations";
import { isJobId, type JobId, type JobRunName, type JobRunStatus } from "./ids";
import { AGY_DEFAULT_EFFORT, AGY_DEFAULT_MODEL, isLlmProvider } from "./llm-vocab";
import { JOB_META, JOB_ORDER, jobLabelOf, type JobGroup, type JobMeta, type JobMode } from "./registry-meta";
import { installedRecommendations, loadCallPolicies, loadJobPolicies, loadJobPolicyRows, loadKindPolicyRows, loadLlmPolicy, providerPauses, resolveCallPolicies, resolveCallPolicy, type EffectiveCallPolicy, type EffectiveJobPolicy, type LlmPolicy, type PolicySource } from "./policy";
import { blockingProvider, isPaused } from "./scheduler";
import { JOB_REGISTRY } from "./registry";
import type { JobCtx } from "./runners/types";
import { isRoundJob, runFactsOf, RUN_FACT_ROWS } from "./state";
import { todayLlmCalls, type BlockedReason } from "./run-record";
import { summarizeRun } from "./summary";
import { loadHeartbeat, tickStale, type Heartbeat } from "./heartbeat";
import { readDaemonLogTail } from "@/ops/daemon-log";
import { coverageCycle, ageDays, coverageState, loadCoverage, TARGET_MAX_AGE_DAYS, type Coverage, type CoverageJob } from "./coverage";
import { CURATE_BATCH_MAX, countRecheckBacklog, freshCyclePlan, loadFreshCreatedAts } from "@/curate/candidates";
import { VERIFY_COUNT_PEEK } from "@/jobs/runners/verify";

export type JobRowStatus = "idle" | "running" | "blocked" | "off" | "backoff";

/** 이력 표 한 줄(§5 열 = 잡·시각·소요·상태·요약·공급자/모델 — R18 정본).
 *  **진행 중 = finishedAt === null**이다(R38) — 미완 행의 status 컬럼은 기본값·직전 집계라 화면은 finishedAt을
 *  먼저 본다(요약 문장은 "진행 중"). 단위 수는 요약 문장 머리("논문 3")에 이미 있어 칸을 따로 두지 않는다.
 *  label = registry-meta jobLabelOf(R27 — 잡 라벨 함수 한 벌, 구 이름 포함). */
export type RunView = {
  id: string;
  job: JobRunName;
  label: string;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  status: JobRunStatus;
  summary: string;
  /** 실제 답한 공급자(claude·codex·구 judge 행의 ollama). 공급자를 안 쓰는 잡 행의 claude/codex는 null로 무시(providerOf). */
  provider: string | null;
  model: string | null;
};

/** 잡 표 한 행(§6-3 — 열: 잡(+ⓘ)·상태·주기/상한·마지막·다음). */
export type JobRowView = {
  id: JobId;
  label: string;
  group: JobGroup;
  mode: JobMode;
  describe: JobMeta["describe"];
  status: JobRowStatus;
  cadence: string;
  last: { at: string; summary: string; status: JobRunStatus } | null;
  /** at = 주기 잡의 다음 도래(또는 백오프 끝), backlog = 지금 처리 가능한 단위 수 — cheapBacklog 잡만(R40),
   *  hasWork가 던지면 비움. backlog가 없으면 화면은 "—". rateResetAt = 시간당 상한에 닿은 즉시·배치 잡이 다시 뽑힐
   *  근사 시각(ISO — rateResetAtOf, 있을 때만). */
  next: { at?: string; backlog?: number; rateResetAt?: string };
  policy: EffectiveJobPolicy;
  /** job_policy 행에 공급자·모델·effort 덮어쓰기가 하나라도 있나("다르게" 표시). */
  overrides: boolean;
  /** 수확 커버리지(src/jobs/coverage.ts) — 목표 최대 나이가 있는 수확 잡 넷(s2·cwc·github·authors)만. loadCoverage가 던지면
   *  비운다(backlog와 같은 격리 — 표는 산다). 펼침의 "범위" 줄이 읽는다(labels coverageLine). */
  coverage?: CoverageView;
  /** "한 바퀴에 얼마나 걸리나"(10-05) — curate(안 본 개념을 몇 회차에)와 시간당 상한이 있는 LLM 잡 중 백로그를 싸게 세는 것
   *  (백로그 ÷ 시간당 상한). 재료를 못 읽으면 비운다(coverage와 같은 격리). 펼침의 "소요" 줄이 읽는다(labels paceLine). */
  pace?: PaceView;
  /** job_policy 행 **그대로**(행이 없으면 전부 null) — 편집 폼의 출발값(Task 9 수정 라운드 1 M1). policy는 전역·기본값을
   *  이미 풀어 넣은 유효값이라 폼이 그것으로 시작하면 저장 한 번에 "전역 따름"(null)이 그 순간의 전역 값으로 박힌다.
   *  updatedAt은 사람이 저장할 때만 바뀐다 — 화면이 편집 초안을 서버 값으로 되돌리는 key로 쓴다. */
  raw: JobPolicyRaw;
  /** "다르게"(주 묶음)를 끄면 이 잡의 칸이 따르는 공급자 — 이 잡을 집으로 둔 호출 종류가 모두 같은 공급자로 풀리면 그것(추천 주 공급자 agy 등 — 잡 칸 없이 푼 값),
   *  갈리거나 종류가 없으면 전역 주 공급자. 편집 화면의 주 초안 출발값이자 폴백이 주와 겹치는지 가리는 재료다(labels.jobPolicyPatchOf) — 풀린 글이 아니라 값 그대로. */
  inheritedProvider: LlmProvider;
  /** 지금 이 잡 칸의 폴백을 받는 공급자 — 이 잡을 집으로 둔 종류의 폴백이 모두 같으면 그것, 갈리거나 종류가 없으면 잡 단위 정책의 폴백 공급자(null = 폴백 없음).
   *  폴백 "따로" 초안의 출발값이다(labels.initialFallbackDraft) — 켜고 그대로 저장해도 지금과 같다. */
  fallbackProvider: LlmProvider | null;
  /** 이 잡이 부르는 호출 종류 줄(JOB_META[id].kinds 순서) — 종류가 없는 잡(수확 잡)은 빈 목록. loadJobsState가 채운다(loadJobTurn의 행에는 없다). */
  kinds: KindRowView[];
};

/** 잡 행에서 종류 줄(kinds)을 뺀 것 — jobRow가 만든다. 종류 줄은 7일 기록 · 모델 목록을 읽어야 해서 잡 표(loadJobsState)만 덧붙인다(loadJobTurn은 읽지 않는다). */
export type JobRowBase = Omit<JobRowView, "kinds">;

/** 호출 종류 줄(호출 종류 설계 §6 · §7) — 종류의 뜻(label · does · webSearch)은 CALL_KINDS 한 벌, 값은 정책 해석기와 7일 기록에서 온다.
 *  week = 지난 7일 기록 그대로(못 읽은 답 · 토큰 · 사용량 없음 수까지 — 무엇을 보일지는 화면이 정한다). **그 7일에 그 종류를 부른 기록이 없으면 null**이다 — 0을 지어내지 않는다.
 *  byModelShare = 지난 7일 **실제로 답한** 모델("공급자:모델" 기록 그대로)별 호출 비율 — 많은 순 · 같으면 이름순. primaryText · fallbackText = 지금 실제로 도는 값 한 줄(`모델 · effort(출처)` — slotText) · primaryChip = 같은 풀이의 칩 글(`짧은 모델 · effort` — slotChip),
 *  source = 주 칸의 출처 · why = 주 칸이 추천표에서 왔을 때만 그 추천의 한 줄 근거. alerts = 이 종류의 새 모델 · 세대 · 은퇴 · 별칭 이동 알림(model-watch.ts modelAlerts). */
export type KindRowView = {
  id: CallKindId;
  label: string;
  does: string;
  webSearch: CallKindMeta["webSearch"];
  week: KindTally | null;
  byModelShare: { label: string; share: number }[];
  primaryText: string;
  /** 주 칸의 칩 글 `짧은 모델 · effort` — primaryText와 같은 풀이(model-watch.ts slotChip). */
  primaryChip: string;
  fallbackText: string | null;
  source: PolicySource;
  why: string | null;
  alerts: ModelAlert[];
  /** llm_kind_policy 행 **그대로**(행이 없으면 전부 null) — 종류 칸 편집 초안의 출발값(잡 줄의 raw와 같은 까닭: 풀린 글에서 초안을 짓지 않는다).
   *  updatedAt은 사람이 저장할 때만 바뀐다 — 화면이 초안을 서버 값으로 되돌리는 key로 쓴다. */
  raw: KindPolicyRaw;
  /** 이 종류의 주 칸(공급자 묶음)을 비우면 따르는 공급자 = 집 잡 칸 → 전역 순으로 푼 값. 폴백이 주와 겹치는지 가리는 재료(labels.kindPolicyPatchOf). */
  inheritedProvider: LlmProvider;
  /** 지금 이 종류의 폴백을 받는 공급자(풀린 정책 그대로 — null = 폴백 없음). 폴백 칸 초안의 출발값(labels.initialKindDraft)이다 — "따로"를 켜고 그대로 저장해도 지금과 같다. */
  fallbackProvider: LlmProvider | null;
  /** 이 종류의 집 잡(CALL_KINDS[kind].home)의 화면 이름 — 출처 낱말("<이름> 잡에 따로 둠")과 종류 칸 고치기의 빈 칸 이름이 어느 잡 칸을 따르는지 밝히는 재료. 같은 종류가 다른 잡 줄 밑에 그려져도(연결 제안 → 정리 노트 줄) 집 잡은 하나다. */
  homeLabel: string;
  /** 종류 칸 고치기를 세울 종류인가 — 집 잡이 부르는 종류가 둘 이상일 때만(설계 §5). 집 잡이 종류 하나뿐이면 그 잡 줄의 "다르게"가 주·폴백을 함께 고친다 — 같은 층이 두 자리에서 고쳐지지 않게. */
  editable: boolean;
};

/** 종류 칸의 저장값 그대로 — 주 묶음 셋 · 폴백 묶음 셋(null = 덮어쓰지 않음). */
export type KindPolicyRaw = {
  provider: LlmProvider | null;
  model: string | null;
  effort: string | null;
  fallbackProvider: LlmProvider | null;
  fallbackModel: string | null;
  fallbackEffort: string | null;
  updatedAt: string | null;
};

/** 잡 행의 커버리지 칸 — 시각이 아니라 **일수**로 내린다(화면은 계산하지 않는다 — 판정·나이는 여기서 한 번).
 *  oldestDays = 가장 오래된 수확이 며칠 전인가(coverage.ts ageDays — 올림, 수확 기록이 없으면 null) · stale = 목표의 두 배를
 *  넘긴 대상 수 · state = coverage.ts coverageState(비율 판정) · achievableDays·budgetBound = 그 잡의 유효 주기로 다시 잰 값
 *  (coverage.ts coverageCycle — loadCoverage는 캐시라 주기를 모른 채 매일 한 회차로 잰다. 주기 3일이면 예산에 묶인 한 바퀴도
 *  세 배다). budgetBound = 예산이 회차를 잘라 늘어난 것인가(아니면 주기 때문 — 범위 줄 문구가 가른다). */
export type CoverageView = {
  oldestDays: number | null;
  never: number;
  stale: number;
  targets: number;
  targetDays: number;
  achievableDays: number;
  budgetBound: boolean;
  state: "ok" | "stale";
};

/**
 * 잡 행의 "소요" 칸 — 화면은 계산하지 않는다(수는 여기서 한 번).
 *   curate: fresh = 안 본 개념 수 · batches = 지금 회차가 싣는 장 수 · batchSize = 한 장의 개념 수(CURATE_BATCH_MAX) · rounds = 다 실릴
 *           때까지의 회차 수(회차 선별과 같은 함수 freshCyclePlan을 유효 주기로 굴린 값 — 새 개념 유입은 모른다) · days = rounds × 주기 ·
 *           more = 굴림 상한 안에 안 끝났다(rounds·days는 "이상") · recheck = 다시 볼 개념 수(이미 실렸지만 아직 개별로 안 봤거나
 *           본문이 바뀐 것 — candidates.ts countRecheckBacklog. 다음 회차에 30종씩 여러 장으로 실린다 — 한 바퀴 계산과는 별개의 수).
 *   rate:   backlog = 지금 처리 가능한 단위 수(next.backlog와 같은 수) · unit = 잡 메타의 단위 낱말 · hours = ⌈backlog ÷ perHour⌉ ·
 *           windowHours = 조용한 시간 창이 하루 일부만 열려 있으면 그 시간 수(하루 종일이거나 창을 안 지키는 잡이면 null) ·
 *           days = ⌈hours ÷ windowHours⌉(창이 있을 때만) · atLeast = 백로그가 세는 상한(VERIFY_COUNT_PEEK)에 닿았다(수는 "이상").
 *           일일 호출 상한·공급자 정지·다른 잡과의 교대는 반영하지 않는다 — 그래서 화면은 "약"이라 적는다.
 */
export type PaceView =
  | { kind: "curate"; fresh: number; batches: number; batchSize: number; rounds: number; days: number; more: boolean; recheck: number }
  | { kind: "rate"; backlog: number; unit: string; perHour: number; hours: number; windowHours: number | null; days: number | null; atLeast: boolean };

/** 시간당 상한이 있는 LLM 잡의 소요(순수) — 백로그 0·상한 없음·주기 잡이면 null(줄 없음). */
export function ratePaceOf(
  meta: JobMeta, policy: Pick<EffectiveJobPolicy, "perHour">, llm: Pick<LlmPolicy, "windowStartHour" | "windowEndHour">,
  backlog: number | undefined,
): PaceView | null {
  if (meta.group !== "llm" || meta.mode === "periodic" || policy.perHour == null || policy.perHour <= 0) return null;
  if (backlog == null || backlog <= 0) return null;
  const hours = Math.ceil(backlog / policy.perHour);
  // 창 = [start, end) 시(자정을 넘는 창 포함). start == end는 하루 종일(cadenceOf와 같은 판정).
  const windowHours = meta.usesWindow && llm.windowStartHour !== llm.windowEndHour
    ? (llm.windowEndHour - llm.windowStartHour + 24) % 24
    : null;
  return {
    kind: "rate", backlog, unit: meta.unit, perHour: policy.perHour, hours, windowHours,
    days: windowHours == null ? null : Math.ceil(hours / windowHours),
    atLeast: meta.id.startsWith("verify.") && backlog >= VERIFY_COUNT_PEEK,
  };
}

/** curate의 소요(순수 조립) — 안 본 개념의 생성 시각들을 회차 선별과 같은 함수로 굴린다. recheck(다시 볼 개념 수)는 받은 그대로 싣는다. */
export function curatePaceOf(createdAts: readonly Date[], now: Date, intervalDays: number, recheck: number): PaceView {
  const plan = freshCyclePlan(createdAts, now, intervalDays);
  return {
    kind: "curate", fresh: createdAts.length, batches: plan.batches, batchSize: CURATE_BATCH_MAX,
    rounds: plan.rounds, days: plan.rounds * intervalDays, more: plan.capped, recheck,
  };
}

export function coverageViewOf(c: Coverage, now: Date, intervalDays: number = 1): CoverageView {
  const cycle = coverageCycle(c.targets, c.targetDays, c.budget, intervalDays);
  return {
    oldestDays: c.oldestAt == null ? null : ageDays(c.oldestAt, now),
    never: c.never,
    stale: c.stale,
    targets: c.targets,
    targetDays: c.targetDays,
    achievableDays: cycle.achievableDays,
    budgetBound: cycle.budgetBound,
    state: coverageState(c),
  };
}

export type JobPolicyRaw = {
  perHour: number | null;
  intervalDays: number | null;
  provider: LlmProvider | null;
  model: string | null;
  effort: string | null;
  /** 폴백 묶음 — 주 묶음과 같은 공급자 단위 규칙(model·effort는 fallbackProvider가 있을 때만 뜻이 있다). */
  fallbackProvider: LlmProvider | null;
  fallbackModel: string | null;
  fallbackEffort: string | null;
  updatedAt: string | null;
};

const NO_ROW: JobPolicyRaw = {
  perHour: null, intervalDays: null, provider: null, model: null, effort: null,
  fallbackProvider: null, fallbackModel: null, fallbackEffort: null, updatedAt: null,
};
const NO_KIND_ROW: KindPolicyRaw = {
  provider: null, model: null, effort: null, fallbackProvider: null, fallbackModel: null, fallbackEffort: null, updatedAt: null,
};

/** 마지막 작업의 상태 — 회차 5어휘 + 지금 도는 중(running = 데몬 가동 중의 열린 행 — 그 행의 status 칸은 자리값이라
 *  싣지 않는다). 좌초 행(데몬 없음 + 열린 행)은 다음 기동이 aborted로 닫는 행이라 미리 aborted로 부른다(결정 ③). */
export type LastWorkStatus = JobRunStatus | "running";

/** 상단 띠의 데몬 칸(브리프 B1 — 결정 ②). "틱"(heartbeat — 데몬이 살아서 판정하고 있다)과 "마지막 작업"(job_runs —
 *  실제로 잡을 돌렸다)은 다른 사실이라 칸도 따로다. 시각은 ISO 문자열(R17·R32). */
export type DaemonView = {
  alive: boolean;
  lockHeld: boolean;
  /** heartbeat 행의 마지막 틱·기동 시각. 행이 없으면(마이그레이션 직후·데몬 미기동) null. */
  tickAt: string | null;
  startedAt: string | null;
  /** 잠금은 쥐었는데 틱이 TICK_STALE_MS를 넘게 멎었다 — "살아는 있는데 응답이 늦다"(heartbeat.ts tickStale). */
  tickStale: boolean;
  lastWork: { at: string; job: JobRunName; label: string; status: LastWorkStatus } | null;
  /** 정지(잠금 없음) ∧ heartbeat 행이 있을 때만(2026-10-25 후속 5) — 데몬이 스스로 남긴 정지 시각·사유(0073 stopped_at·stop_reason —
   *  둘 다 null = 급정지)와 logs/notes-run.log 마지막 줄(daemon-log.ts — 파일이 없거나 못 읽으면 null). 가동 중이면 싣지 않는다. */
  stop?: { at: string | null; reason: string | null; lastLog: string | null };
};

export type JobsStateView = {
  daemon: DaemonView;
  /** pausedUntil = 지금 유효한 정지 시각(지난 값·null은 null) · estimated = 그 시각이 +1h 추정인가(R2 "재개 예정(추정)"). */
  providers: Record<LlmProvider, { pausedUntil: string | null; estimated: boolean }>;
  today: { calls: number; cap: number | null };
  jobs: JobRowView[];
  recent: RunView[];
  /** 종류별 기록이 시작된 날(ISO — 7일 기록 가운데 summary.kinds가 있는 가장 이른 행, 나이 무관). 기록이 하나도 없으면 null. 7일보다 짧으면 화면이 "기록 시작 <날짜>"로 적는다. */
  kindsSince: string | null;
  /** 알림이 하나라도 있는 호출 종류 수(종류 줄 alerts의 합집합 — 한 종류에 알림이 여럿이어도 1). */
  alertsKinds: number;
  /** 모델 추천을 비교한 날(model-recommendations.json comparedAt). */
  comparedAt: string;
  /** codex 모델 목록을 읽었나(models_cache.json 파일이 있고 읽혔다). false면 새 모델은 셀 수 없다. */
  modelListRead: boolean;
  /** codex 모델 목록을 받은 때(models_cache.json fetched_at, ISO). 목록을 못 읽었거나 받은 때가 적혀 있지 않으면 null — 둘은 modelListRead가 가른다. */
  modelListFetchedAt: string | null;
  /** 칸을 비워 두면 도는 CLI 기본값 한 줄 — codex "gpt-6.2-astra · low"(모델 목록의 기본 effort) · claude "opus[1m] · high"(개인 설정) · agy "gemini-4-neon · medium"(호출 조립이 채우는 값). 모르는 칸은 "알 수 없음". */
  defaults: Record<LlmProvider, string>;
};

/** loadJobsState 셋째 인자(선택) — 계약 시그니처 (db, now)는 그대로 두고 테스트 주입·이력 필터만 여기로. */
export type LoadJobsStateDeps = {
  /** 잡별 지금 처리 가능한 단위 수 — 기본은 레지스트리 hasWork(웹 컨텍스트). cheapBacklog 잡에만 불린다. 테스트가 주입한다. */
  hasWork?: (id: JobId, policy: EffectiveJobPolicy, llm: LlmPolicy) => Promise<number>;
  /** 수확 커버리지 로더 — 기본은 coverage.ts loadCoverage. 테스트가 던지는 로더를 주입해 격리를 본다. */
  loadCoverage?: (db: Db, opts: { now?: Date }) => Promise<Record<CoverageJob, Coverage>>;
  /** 안 본 개념의 생성 시각 로더 — 기본은 curate/candidates.ts loadFreshCreatedAts. 테스트가 주입한다. */
  loadFreshCreatedAts?: (db: Db) => Promise<Date[]>;
  /** 다시 볼 개념 수 로더 — 기본은 curate/candidates.ts countRecheckBacklog(count 질의 1개). 테스트가 주입한다. */
  countRecheckBacklog?: (db: Db) => Promise<number>;
  /** codex 모델 목록 읽기 — 기본은 model-watch.ts readCodexModelsCache(이 기기의 models_cache.json). 테스트가 주입한다. */
  readCodexModelsCache?: () => CodexModelsCache | null;
  /** claude 개인 설정 읽기 — 기본은 model-watch.ts readClaudeDefaults(settings.json의 model · effortLevel). 테스트가 주입한다. */
  readClaudeDefaults?: () => { model: string | null; effort: string | null } | null;
  /** 이력 표 필터(§5 잡 필터) — 구 값도 받는다(과거 행을 거르는 필터라서). */
  job?: JobRunName;
  /** 추천표 — 기본은 이 설치본의 것(policy.ts installedRecommendations — agy가 없으면 추천 주 공급자 agy를 뺀다). 테스트가 고정 표를 끼운다. */
  recommendations?: ModelRecommendations;
};

/** 이력 표 길이(§5 "최근 50"). */
export const RECENT_RUNS_LIMIT = 50;
/** 잡 행이 읽는 최근 행 수 — 미완 행(도는 중인 단위·회차 — 잡마다 하나)과 마지막 종결 행만 보면 된다. */
const ROW_RUNS = 5;
const DAY = 86_400_000;
/** 시간당 상한의 창 — 데몬 RateWindow와 같은 (now-60분, now](정확히 60분 전은 이미 창 밖). */
const HOUR = 60 * 60_000;

/**
 * 시간당 상한 재개 시각(웹 파생 — 데몬의 링은 메모리라 웹이 못 본다). 그 잡의 최근 행 중 **최근 60분 안에 끝난 행**의
 * unit_count 합(회차 행은 그 회차의 단위 수, 버킷 행은 그 행에 누적된 단위 수)이 perHour 이상이면, 창 안 가장 이른
 * finished_at + 60분에 창이 한 칸 빈다고 본다. 근사인 이유: 버킷 행은 여러 단위를 한 finished_at(마지막 단위)으로 접어
 * 링의 단위별 시각을 잃고, 수동 실행이 상한을 넘기면 한 칸이 비어도 아직 상한일 수 있다 — 화면용 안내이지 판정이 아니다
 * (판정은 데몬 링이 한다). 열린 행
 * (finished_at null)은 아직 "끝낸" 단위가 아니라 세지 않는다. perHour null(주기 잡)·0 이하(끔)는 null.
 * rows는 jobRow가 이미 읽은 최근 RUN_FACT_ROWS행이다(질의를 늘리지 않는다 — 한 시간에 그보다 많은 행이 끝나는 잡은 없다).
 */
export function rateResetAtOf(
  rows: readonly Pick<JobRunRow, "finishedAt" | "unitCount">[], perHour: number | null, now: Date,
): Date | null {
  if (perHour == null || perHour <= 0) return null;
  let used = 0;
  let earliest: number | null = null;
  for (const r of rows) {
    if (r.finishedAt == null) continue;
    const t = r.finishedAt.getTime();
    if (now.getTime() - t >= HOUR || t > now.getTime()) continue;
    used += r.unitCount ?? 0;
    earliest = earliest == null ? t : Math.min(earliest, t);
  }
  return used >= perHour && earliest != null ? new Date(earliest + HOUR) : null;
}

/** postgres-js는 배열, PGlite 드라이버는 { rows }를 돌려준다 — db.execute 결과를 한 자리에서 편다. */
function rowsOf<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  return (res as { rows?: T[] } | null)?.rows ?? [];
}

/** 결정 ① — 키는 코드 상수라 raw로 박는다(oid 비교의 파라미터 타입 추론에 맡기지 않는다). 술어는 데몬의
 *  잠금 건강 질의(Task 3 daemon-guards lockHealth)와 같고, pid를 거르지 않는 것만 다르다(웹은 잠금 주인이 아니다).
 *  pid로 거르지 않으니 **지금 DB로 좁힌다** — pg_locks는 서버 전체 표이고 advisory lock은 DB마다 따로다. 2026-12-03 새 설치 리허설에서
 *  같은 PostgreSQL의 다른 Ah DB(운영 서재)의 잠금을 세어, 데몬을 띄우지 않은 DB가 "데몬 가동 · 잠금 보유"라고 했다. */
export async function daemonLockHeld(db: Db): Promise<boolean> {
  const res = await db.execute(
    sql`select count(*)::int as n from pg_locks where locktype = 'advisory' and objid = ${sql.raw(String(NOTE_RUNNER_LOCK_KEY))} and granted and database = (select oid from pg_database where datname = current_database())`,
  );
  return Number(rowsOf<{ n: number }>(res)[0]?.n ?? 0) > 0;
}

/** 공급자 정지 시각 — **지난 값은 정지가 아니다**(자동 재개: 판정이 스스로 통과하는 것과 같은 술어, R2 null = 정지 아님). */
export function pausedUntilOf(llm: LlmPolicy, provider: LlmProvider, now: Date): Date | null {
  const until = providerPauses(llm)[provider];
  return isPaused(until, now) ? until : null;
}

/**
 * 결정 ④ — 정지 시각이 CLI가 알려 준 재설정 시각인가, 모르는 한도의 +1h 추정인가(R2 · 화면 "재개 예정(추정)").
 * paused_<p>_until 칸에는 출처가 없다(0051 컬럼 밖 — pauseProvider(db, p, null)이 now+1h를 **값으로** 저장한다).
 * Task 7은 blocked 기록에 고정 형상 { blockedReason: "limit:<p>", resetAt: ISO | null }을 싣는다(R37). 그래서 그
 * 공급자의 **최신 활동** 한도 기록(버킷 행은 시작 뒤에도 finished_at이 전진하므로 coalesce(finished_at, 무한대)
 * 순 — 열린 행은 지금 쓰이는 중이라 가장 최근이다, 수정 라운드 1 m2)의 resetAt이 정지 시각과 **같은 순간**일 때만 확정(false)이다. resetAt null(= +1h 경로)·기록 없음(0051
 * 백필분·폴백이 받아 blocked 행이 안 생긴 한도)·다른 시각은 추정(true) — 모르면 추정이라 말한다(반대로 틀리면
 * 사람이 없는 재설정 시각을 믿는다).
 */
export async function pauseEstimated(db: Db, provider: LlmProvider, until: Date): Promise<boolean> {
  const reason: BlockedReason = `limit:${provider}`;
  const [row] = await db
    .select({ summary: jobRuns.summary })
    .from(jobRuns)
    .where(sql`${jobRuns.summary}->>'blockedReason' = ${reason}`)
    .orderBy(desc(sql`coalesce(${jobRuns.finishedAt}, 'infinity'::timestamp)`))
    .limit(1);
  const reset = (row?.summary as Partial<BlockedRunSummary> | undefined)?.resetAt;
  return !(typeof reset === "string" && new Date(reset).getTime() === until.getTime());
}

/** 주기/상한 칸 한 줄. 창은 usesWindow 잡만 지키고, start == end(하루 종일 — 0051 기본 0·0)면 적지 않는다. */
export function cadenceOf(meta: JobMeta, policy: EffectiveJobPolicy, llm: LlmPolicy): string {
  if (meta.mode === "periodic") return `${policy.intervalDays ?? meta.defaults.intervalDays ?? 7}일마다`;
  const head = meta.mode === "immediate" ? "도착 즉시" : "배치";
  const cap = policy.perHour == null ? "상한 없음" : `시간당 ≤${policy.perHour}`;
  const win = meta.usesWindow && llm.windowStartHour !== llm.windowEndHour
    ? ` · ${llm.windowStartHour}~${llm.windowEndHour}시`
    : "";
  return `${head} · ${cap}${win}`;
}

/**
 * 이력 행의 공급자 칸(Task 8 코디네이터 판정 b) — 공급자를 안 쓰는 잡(usesProvider=false: 수확 6종) 행에
 * 적힌 claude/codex는 **무시**한다. 그 값은 그 잡이 LLM 공급자에게 답을 받았다는 사실이 아니라 데몬의 "공급자 없는
 * 잡의 blocked" 정규화(loop.ts normalizeNoProviderBlocked — 한도 사실만 버리고 provider 칸은 남긴다)의 찌꺼기라,
 * 그대로 보이면 화면이 "수확 잡이 claude를 썼다"로 오독한다. 구 judge의 "ollama"(schema 도크 — 의도된 기록)와 구 잡
 * 행(메타 없음 — 구 notes 행은 실제 공급자)은 그대로 둔다.
 */
function providerOf(r: Pick<JobRunRow, "job" | "provider">): string | null {
  const p = r.provider ?? null;
  if (p == null || !isJobId(r.job) || JOB_META[r.job].usesProvider) return p;
  return isLlmProvider(p) ? null : p;
}

export function toRunView(r: JobRunRow): RunView {
  const done = r.finishedAt != null;
  return {
    id: r.id,
    job: r.job,
    label: jobLabelOf(r.job),
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
    durationMs: r.finishedAt == null ? null : r.finishedAt.getTime() - r.startedAt.getTime(),
    status: r.status,
    summary: done ? summarizeRun(r.job, (r.summary ?? {}) as Record<string, unknown>, r.unitCount, r.status) : "진행 중",
    provider: providerOf(r),
    model: r.model ?? null,
  };
}

/** 잡 한 개의 최근 회차(Task 9 잡 행 펼침 "최근 5" — R23). 질의는 recentRuns 한 벌(인덱스 (job, startedAt)). */
export async function loadRecentRunsByJob(db: Db, jobId: JobRunName, limit: number = 5): Promise<RunView[]> {
  return (await recentRuns(db, limit, jobId)).map(toRunView);
}

/** hasWork 전용 컨텍스트 — 웹 서버는 LLM·임베딩을 부르지 않는다(§7.8). 부르면 던지고, 그 행의 backlog만 빈다. */
function webCtx(db: Db, policy: EffectiveJobPolicy, llm: LlmPolicy): JobCtx {
  const refuse = async (): Promise<never> => {
    throw new Error("웹 서버는 LLM·임베딩을 부르지 않는다(hasWork 전용 컨텍스트)");
  };
  return {
    // callPolicies(필수 칸)는 전역 행만으로 푼 값이다 — 호출하지 않는 컨텍스트라 읽히지 않고, 판정에도 쓰지 않는다(막힘 판정은 jobRow가 잡·종류 행으로 푼 정책을 따로 읽는다).
    db, policy, llm, callLlm: refuse, callPolicies: resolveCallPolicies(llm), embed: refuse, log: () => {}, shouldStop: () => true, manual: false,
    rateRemaining: Number.POSITIVE_INFINITY, // hasWork만 부른다 — 링은 데몬 메모리라 웹은 모른다
  };
}

/**
 * 잡 행의 판정 파생 한 벌 — rows = recentRuns(db, RUN_FACT_ROWS, id)(startedAt 내림). /status 신선도 카드의 "예정"도
 * 이것과 periodicNextAt을 부른다(audit A35 — 두 화면이 같은 다음 시각을 말한다).
 *   running = 진행 중(결정 ③) — 미완 행이 있어도 데몬이 없으면 좌초일 뿐이다(다음 기동의 abortUnfinishedRuns가 닫는다).
 *   facts   = 데몬과 같은 함수·같은 범위(R39): 회차 잡만 jobBackoffUntil, 버킷 잡은 null(단위 억제는 데몬 메모리라
 *             웹이 모른다 — 화면 "—"). failureStreakOf를 여기서 직접 부르지 않는다.
 *   boMs    = 살아 있는 백오프 끝 — 도는 회차의 열린 행은 판정 입력에서 실패로 세어지므로(좌초 대비 규율) 도는 동안에는
 *             백오프를 싣지 않는다.
 */
export function runTimingOf(rows: JobRunRow[], roundJob: boolean, lockHeld: boolean, now: Date, retryPartial = false) {
  const runs = rows.slice(0, ROW_RUNS);
  const running = lockHeld && runs.some((r) => r.finishedAt == null);
  const facts = runFactsOf(rows, roundJob, retryPartial);
  const boMs = !running && facts.backoffUntil != null && facts.backoffUntil.getTime() > now.getTime()
    ? facts.backoffUntil.getTime()
    : null;
  return { runs, running, facts, boMs };
}

/** 주기 잡의 다음 도래 = max(마지막으로 돈 회차 + 간격, 살아 있는 백오프 끝). lastAt은 데몬 periodicDue와 같은 칸 —
 *  호출부가 `facts.lastDoneAt ?? facts.lastOkAt`(성공 ∪ 처리 1건 이상 partial — 2026-10-25 후속 5)을 넘긴다. */
export function periodicNextAt(lastAt: Date | null, intervalDays: number, boMs: number | null, now: Date): Date {
  const due = lastAt == null ? now.getTime() : lastAt.getTime() + intervalDays * DAY;
  return new Date(Math.max(due, boMs ?? 0));
}

async function jobRow(
  db: Db, id: JobId, now: Date, llm: LlmPolicy, policy: EffectiveJobPolicy, callPolicies: Record<CallKindId, EffectiveCallPolicy>,
  lockHeld: boolean, raw: JobPolicyRaw,
  hasWork: NonNullable<LoadJobsStateDeps["hasWork"]>,
  coverage: CoverageView | undefined,
): Promise<JobRowBase> {
  const meta = JOB_META[id];
  // 한 질의(수정 라운드 1 m1): 판정 입력 RUN_FACT_ROWS행을 읽어 잡 행의 최근 ROW_RUNS행과 facts를 둘 다 파생한다.
  const rows = await recentRuns(db, RUN_FACT_ROWS, id);
  const { runs, running, facts, boMs } = runTimingOf(rows, isRoundJob(JOB_REGISTRY[id]), lockHeld, now, JOB_META[id].retryPartial === true);
  // 미완 행은 "도는 중"이지 회차 결과가 아니다 — 마지막 회차는 종결 행만으로 고른다.
  const lastRow = runs.find((r) => r.finishedAt != null) ?? null;
  // 막힘 = 호출을 받을 공급자가 없다(R11) — 주 공급자가 정지여도 폴백 ∧ 폴백 공급자가 살아 있으면 잡은 돈다. 잡이 부르는 종류 하나라도 쓸 공급자가 없으면 데몬이 그 잡을 안 고르므로 막힘이다(blockingProvider 한 벌).
  const blocked = blockingProvider({ policy, meta }, callPolicies, providerPauses(llm), now) != null;
  const status: JobRowStatus =
    running ? "running" : !policy.enabled ? "off" : blocked ? "blocked" : boMs != null ? "backoff" : "idle";

  // 백로그는 싼 잡만(R40) — 30초마다 비싼 전수 스캔을 돌리지 않는다. 나머지는 칸을 비운다(화면 "—").
  let backlog: number | undefined;
  if (meta.cheapBacklog) {
    try {
      backlog = await hasWork(id, policy, llm);
    } catch (e) {
      console.error(`[jobs] hasWork(${id}) 실패 — 이 행의 백로그만 비운다`, e);
    }
  }
  const next: JobRowBase["next"] = backlog === undefined ? {} : { backlog };
  // 열린 행이 있으면 싣지 않는다(리뷰 m1): 버킷을 잡은 데몬이 다시 도는 뒤에도 최근 60분 합만 보면 최대 한 시간
  // "상한"으로 보인다 — 열려 있다는 사실이 상한이 아님을 말해 준다(좌초 행이면 데몬이 재기동돼 링도 비어 있다).
  const hasOpen = runs.some((r) => r.finishedAt == null);
  const rateReset = meta.mode === "periodic" || hasOpen ? null : rateResetAtOf(rows, policy.perHour, now);
  if (rateReset != null) next.rateResetAt = rateReset.toISOString();
  if (meta.mode === "periodic") {
    const interval = policy.intervalDays ?? meta.defaults.intervalDays ?? 7;
    next.at = periodicNextAt(facts.lastDoneAt ?? facts.lastOkAt, interval, boMs, now).toISOString();
  } else if (boMs != null) {
    next.at = new Date(boMs).toISOString();
  }

  return {
    id, label: meta.label, group: meta.group, mode: meta.mode, describe: meta.describe,
    status,
    cadence: cadenceOf(meta, policy, llm),
    last: lastRow == null ? null : {
      at: lastRow.startedAt.toISOString(),
      summary: summarizeRun(lastRow.job, (lastRow.summary ?? {}) as Record<string, unknown>, lastRow.unitCount, lastRow.status),
      status: lastRow.status,
    },
    next,
    policy,
    overrides: raw.provider != null || raw.model != null || raw.effort != null,
    ...(coverage === undefined ? {} : { coverage }),
    raw,
    inheritedProvider: llm.provider,
    fallbackProvider: policy.fallbackProvider,
  };
}

/**
 * 상단 띠 데몬 칸 한 벌(결정 ①②) — loadJobsState가 부르고, 데몬을 말하는 다른 화면도 이 함수를 부른다(audit A35 —
 * 두 화면이 같은 말). lockHeld를 이미 읽은 호출부는 넘겨 질의를 아낀다.
 * 마지막 작업 = 필터와 무관하게 전 잡의 최신 활동 행. job_runs는 하루 수백 행 규모라 coalesce 정렬의 전 표 훑기를 받는다.
 * 열린 행의 활동 시각: 데몬 가동 중이면 지금(무한대로 맨 앞에 세우고 값은 now — 상태 running), 아니면 좌초라
 * started_at(상태 aborted — 다음 기동의 abortUnfinishedRuns가 그렇게 닫는다).
 */
export async function loadDaemonView(db: Db, now: Date = new Date(), lockHeld?: boolean): Promise<DaemonView> {
  const held = lockHeld ?? await daemonLockHeld(db);
  const beat = await loadHeartbeat(db);
  const openAt = held ? sql`'infinity'::timestamp` : sql`${jobRuns.startedAt}`;
  const [latest] = await db
    .select({ job: jobRuns.job, status: jobRuns.status, startedAt: jobRuns.startedAt, finishedAt: jobRuns.finishedAt })
    .from(jobRuns)
    .orderBy(desc(sql`coalesce(${jobRuns.finishedAt}, ${openAt})`))
    .limit(1);
  let lastWork: DaemonView["lastWork"] = null;
  if (latest != null) {
    const open = latest.finishedAt == null;
    lastWork = {
      at: (latest.finishedAt ?? (held ? now : latest.startedAt)).toISOString(),
      job: latest.job,
      label: jobLabelOf(latest.job),
      status: !open ? latest.status : held ? "running" : "aborted",
    };
  }
  const view: DaemonView = {
    alive: held,
    lockHeld: held,
    tickAt: beat?.tickAt.toISOString() ?? null,
    startedAt: beat?.startedAt.toISOString() ?? null,
    tickStale: tickStale(held, beat?.tickAt ?? null, now),
    lastWork,
  };
  if (!held && beat != null) view.stop = { ...stopFactsOf(beat), lastLog: await daemonLogTail() };
  return view;
}

/** 정지 사실 두 칸(ISO) — 데몬 칸과 홈 경보(alerts.ts)가 같은 heartbeat 행을 같은 말로 옮긴다. */
export function stopFactsOf(beat: Pick<Heartbeat, "stoppedAt" | "stopReason">): { at: string | null; reason: string | null } {
  return { at: beat.stoppedAt?.toISOString() ?? null, reason: beat.stopReason };
}

/** 로그 꼬리 — 못 읽으면 null(데몬 칸 한 줄 때문에 띠 전체를 잃지 않게). */
export async function daemonLogTail(): Promise<string | null> {
  try {
    return await readDaemonLogTail();
  } catch (e) {
    console.warn(`[jobs] 데몬 로그 꼬리 읽기 실패 — ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

/** 잡 하나의 지금 상태 + 데몬 칸 — 인박스의 기계 차례 줄(인용·출처 흐름)이 읽는다. /status/jobs 잡 표의 그 행과 **같은 조립**(jobRow)이라
 *  두 화면이 같은 회차를 같은 말로 적는다. 백로그는 세지 않는다(부르는 쪽이 자기 술어로 센 수를 이미 쥐고 있다). */
export async function loadJobTurn(db: Db, id: JobId, now: Date = new Date()): Promise<{ row: JobRowBase; daemon: DaemonView }> {
  const llm = await loadLlmPolicy(db);
  const policies = await loadJobPolicies(db, llm);
  const callPolicies = await loadCallPolicies(db, llm); // 막힘 판정이 잡이 부르는 종류도 본다(데몬과 같은 규칙)
  const lockHeld = await daemonLockHeld(db);
  const row = await jobRow(db, id, now, llm, policies[id], callPolicies, lockHeld, NO_ROW, async () => 0, undefined);
  return { row, daemon: await loadDaemonView(db, now, lockHeld) };
}

/** 종류 줄이 보이는 기록 길이(일) — 호출 종류 설계 §6 "지난 7일". */
const KIND_WEEK_DAYS = 7;

/** 지난 7일 종류별 기록 + 기록이 시작된 날. */
export type KindWeek = { since: Date | null; byKind: KindTallies };

/** 기록이 시작된 날 — 한 번 찾으면 바뀌지 않는다(가장 이른 행은 새 행이 늘 뒤에 쌓이고 옛 행은 지워지지 않는다). 그래서 프로세스가 기억하고 30초 새로고침마다 job_runs를 다시 훑지 않는다.
 *  못 찾은 것(null)은 기억하지 않는다 — 첫 기록이 생기면 바로 찾는다. 기억은 DB 연결마다다(운영은 연결 하나, 시험은 DB마다 새로). */
const recordStarts = new WeakMap<Db, Date>();
async function recordStartOf(db: Db, hasKinds: SQL): Promise<Date | null> {
  const known = recordStarts.get(db);
  if (known != null) return known;
  const [first] = await db.select({ at: jobRuns.startedAt }).from(jobRuns).where(hasKinds).orderBy(asc(jobRuns.startedAt)).limit(1);
  if (first == null) return null;
  recordStarts.set(db, first.at);
  return first.at;
}

/**
 * 종류별 7일 기록 — started_at ≥ now − 7일인 job_runs 행의 summary.kinds를 합친다(읽기 · 합치기는 kind-tally.ts 한 벌 — 여기서 따로 읽지 않는다).
 * since = summary에 kinds가 있는 **가장 이른** 행의 시작(7일보다 오래된 것도 센다 — 기록이 언제부터 있는지가 "7일이 다 찼나"의 답이다).
 * kinds가 없는 행(종류 칸이 생기기 전 · 잡이 종류를 안 부르는 행)은 어느 쪽에도 들지 않는다 — 0으로 지어내 더하지 않는다.
 */
export async function loadKindWeek(db: Db, now: Date): Promise<KindWeek> {
  const hasKinds = sql`jsonb_typeof(${jobRuns.summary}->'kinds') = 'object'`;
  const from = new Date(now.getTime() - KIND_WEEK_DAYS * 86_400_000);
  // summary 칸 그대로 읽는다 — 드라이버가 jsonb를 푸는 자리가 칸 매핑이라 식(->)으로 뽑으면 문자열로 올 수 있다.
  const rows = await db.select({ summary: jobRuns.summary }).from(jobRuns).where(and(gte(jobRuns.startedAt, from), hasKinds));
  let byKind: KindTallies = {};
  for (const r of rows) byKind = mergeKindTallies(byKind, readKindTallies(r.summary.kinds));
  return { since: await recordStartOf(db, hasKinds), byKind };
}

/** 칸을 비워 두면 도는 CLI 기본값 한 줄(JobsStateView.defaults) — 모르는 칸은 "알 수 없음"(지어내지 않는다). */
function defaultsOf(cache: CodexModelsCache | null, claude: { model: string | null; effort: string | null } | null): JobsStateView["defaults"] {
  const unknown = "알 수 없음";
  return {
    codex: `${CODEX_DEFAULT_MODEL} · ${defaultEffortOf(CODEX_DEFAULT_MODEL, cache) ?? unknown}`,
    claude: claude?.model == null && claude?.effort == null ? unknown : `${claude.model ?? unknown} · ${claude.effort ?? unknown}`,
    agy: `${AGY_DEFAULT_MODEL} · ${AGY_DEFAULT_EFFORT}`,
  };
}

/** 값이 하나로 모이면 그 값 — 비었거나 갈리거나 null이 섞이면 null(잡 줄 출발 공급자 — 잡을 집으로 둔 종류들이 같은 공급자일 때만 그 공급자를 보인다). */
function agreed(values: readonly (LlmProvider | null)[]): LlmProvider | null {
  const first = values[0] ?? null;
  return first != null && values.every((v) => v === first) ? first : null;
}

/** 종류 칸 행 → 화면의 저장값(행이 없으면 전부 null). */
function kindRawOf(row: KindPolicyRow | undefined): KindPolicyRaw {
  return row == null ? NO_KIND_ROW : {
    provider: row.provider ?? null, model: row.model, effort: row.effort,
    fallbackProvider: row.fallbackProvider ?? null, fallbackModel: row.fallbackModel, fallbackEffort: row.fallbackEffort,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** 지난 7일 실제로 답한 모델의 호출 비율 — 많은 순 · 같으면 이름순(cmpStr). 호출이 없으면 빈 목록. */
function byModelShareOf(week: KindTally | null): KindRowView["byModelShare"] {
  if (week == null || week.calls <= 0) return [];
  return Object.entries(week.byModel)
    .map(([label, n]) => ({ label, share: n / week.calls }))
    .sort((a, b) => b.share - a.share || cmpStr(a.label, b.label));
}

export async function loadJobsState(
  db: Db, now: Date = new Date(), deps: LoadJobsStateDeps = {},
): Promise<JobsStateView> {
  // 순서대로 — loadLlmPolicy는 행이 없으면 만든다(동시에 두 번 만들면 pk가 부딪힌다).
  const llm = await loadLlmPolicy(db);
  const policies = await loadJobPolicies(db, llm); // 같은 전역 스냅샷으로 해석(최종 리뷰 m4)
  const recs = deps.recommendations ?? installedRecommendations();
  const callPolicies = await loadCallPolicies(db, llm, recs); // 막힘 판정이 잡이 부르는 종류도 본다(데몬과 같은 규칙)
  const jobRowsFull = await loadJobPolicyRows(db);
  const lockHeld = await daemonLockHeld(db);
  const policyRows = await db
    .select({
      jobId: jobPolicy.jobId, perHour: jobPolicy.perHour, intervalDays: jobPolicy.intervalDays,
      provider: jobPolicy.provider, model: jobPolicy.model, effort: jobPolicy.effort, updatedAt: jobPolicy.updatedAt,
      fallbackProvider: jobPolicy.fallbackProvider, fallbackModel: jobPolicy.fallbackModel, fallbackEffort: jobPolicy.fallbackEffort,
    })
    .from(jobPolicy);
  const rawById = new Map<string, JobPolicyRaw>(policyRows.map((r) => [r.jobId, {
    perHour: r.perHour, intervalDays: r.intervalDays, provider: r.provider ?? null, model: r.model, effort: r.effort,
    fallbackProvider: r.fallbackProvider ?? null, fallbackModel: r.fallbackModel, fallbackEffort: r.fallbackEffort,
    updatedAt: r.updatedAt.toISOString(),
  }]));
  const kindRaw = await loadKindPolicyRows(db);
  // 호출 종류 줄 재료 — 7일 기록 · 모델 목록 · claude 개인 설정을 한 번씩 읽고(차례로) 종류마다 한 줄로 푼다. 알림은 모델을 부르지 않고 센다(model-watch.ts).
  const cache = (deps.readCodexModelsCache ?? readCodexModelsCacheFile)();
  const claude = (deps.readClaudeDefaults ?? readClaudeDefaultsFile)();
  const week = await loadKindWeek(db, now);
  const answeredIds: Partial<Record<CallKindId, Record<string, number>>> = {};
  for (const [kind, t] of Object.entries(week.byKind) as [CallKindId, KindTally][]) answeredIds[kind] = t.answeredIds;
  const alerts = modelAlerts({ policies: callPolicies, recs: RECOMMENDATIONS, cache, answeredIds });
  const slotCtx = { cache, claude, comparedAt: RECOMMENDATIONS.comparedAt };
  const kindRowOf = (kind: CallKindId): KindRowView => {
    const meta = CALL_KINDS[kind];
    const policy = callPolicies[kind];
    const weekOf = week.byKind[kind] ?? null;
    const homeLabel = JOB_META[meta.home].label;
    return {
      id: kind, label: meta.label, does: meta.does, webSearch: meta.webSearch,
      week: weekOf, byModelShare: byModelShareOf(weekOf),
      primaryText: slotText(policy.primary, slotCtx, homeLabel),
      primaryChip: slotChip(policy.primary, slotCtx),
      fallbackText: policy.fallback == null ? null : slotText(policy.fallback, slotCtx, homeLabel),
      source: policy.primary.source,
      why: policy.primary.source === "recommended" ? recommendationFor(kind, policy.primary.provider)?.why ?? null : null,
      alerts: alerts.filter((a) => a.kind === kind),
      raw: kindRawOf(kindRaw[kind]),
      // 이 종류 칸을 비우면 따르는 공급자 — 집 잡 칸 → 추천 주 공급자(§13.3) → 전역(resolveCallPolicy 한 벌 · 종류 행만 빼고 푼다). 잡 단위 공급자로 두면 agy 종류가 codex에서 출발한다.
      inheritedProvider: resolveCallPolicy(kind, { job: jobRowsFull[meta.home] }, llm, recs).primary.provider,
      fallbackProvider: policy.fallback?.provider ?? null,
      homeLabel,
      editable: (JOB_META[meta.home].kinds ?? []).length >= 2,
    };
  };
  const hasWork = deps.hasWork ?? ((id, policy, l) => JOB_REGISTRY[id].hasWork(webCtx(db, policy, l)));
  // 수확 커버리지 — 한 번에 네 잡(잡마다 집계 1~2개). 던지면 범위 줄만 비운다(backlog와 같은 격리 — 표는 산다).
  let coverage: Record<CoverageJob, Coverage> | null = null;
  try {
    coverage = await (deps.loadCoverage ?? loadCoverage)(db, { now }); // 5분 캐시(coverage.ts — 홈 경보와 한 칸)
  } catch (e) {
    console.error("[jobs] loadCoverage 실패 — 범위 줄만 비운다", e);
  }
  // 주기 = 수확 러너가 회차 크기에 곱하는 값과 같은 사다리(정책 → 메타 기본값 → 1 — runners/harvest.ts intervalOf).
  const coverageOf = (id: JobId): CoverageView | undefined =>
    coverage != null && Object.hasOwn(TARGET_MAX_AGE_DAYS, id)
      ? coverageViewOf(coverage[id as CoverageJob], now, policies[id].intervalDays ?? JOB_META[id].defaults.intervalDays ?? 1)
      : undefined;

  // 잡 전부(`JOB_ORDER` — JOB_IDS의 화면 순열)를 순서대로 — 행마다 인덱스 질의 2개(+ 싼 잡은 hasWork 1개). 병렬로 풀지 않는 것은 웹 풀(max 8)을
  // 표 하나가 다 먹지 않게 하려는 것이다(30초 새로고침이라 지연보다 풀 점유가 비싸다).
  const jobs: JobRowView[] = [];
  for (const id of JOB_ORDER) {
    const row = await jobRow(db, id, now, llm, policies[id], callPolicies, lockHeld, rawById.get(id) ?? NO_ROW, hasWork, coverageOf(id));
    // "소요" 줄 — curate는 안 본 개념의 생성 시각 한 칸짜리 읽기 1개 + 다시 볼 개념 count 1개, 나머지는 이미 센 백로그의 산수. 던지면 그 줄만 비운다.
    let pace: PaceView | null = null;
    try {
      pace = id === "curate"
        ? curatePaceOf(
            await (deps.loadFreshCreatedAts ?? loadFreshCreatedAts)(db), now,
            policies[id].intervalDays ?? JOB_META[id].defaults.intervalDays ?? 7,
            await (deps.countRecheckBacklog ?? countRecheckBacklog)(db),
          )
        : ratePaceOf(JOB_META[id], policies[id], llm, row.next.backlog);
    } catch (e) {
      console.error(`[jobs] 소요 계산(${id}) 실패 — 그 줄만 비운다`, e);
    }
    // 잡 줄의 출발 공급자 — 이 잡을 집으로 둔 종류가 모두 같은 값이면 그 값(잡 단위 정책은 추천 주 공급자 · 추천 폴백을 모른다 — 인용 쌍 판정 잡이면 agy · codex).
    const homed = CALL_KIND_IDS.filter((k) => CALL_KINDS[k].home === id);
    const inherited = agreed(homed.map((k) => resolveCallPolicy(k, { kind: kindRaw[k] }, llm, recs).primary.provider));
    const fallbackOf = agreed(homed.map((k) => callPolicies[k].fallback?.provider ?? null));
    const withKinds: JobRowView = {
      ...row, kinds: (JOB_META[id].kinds ?? []).map(kindRowOf),
      inheritedProvider: inherited ?? row.inheritedProvider,
      fallbackProvider: fallbackOf ?? row.fallbackProvider,
    };
    jobs.push(pace == null ? withKinds : { ...withKinds, pace });
  }

  const daemon = await loadDaemonView(db, now, lockHeld);
  const recent = (await recentRuns(db, RECENT_RUNS_LIMIT, deps.job)).map(toRunView);
  const providerView = async (p: LlmProvider) => {
    const until = pausedUntilOf(llm, p, now);
    return until == null
      ? { pausedUntil: null, estimated: false }
      : { pausedUntil: until.toISOString(), estimated: await pauseEstimated(db, p, until) };
  };

  return {
    daemon,
    providers: { claude: await providerView("claude"), codex: await providerView("codex"), agy: await providerView("agy") },
    // 오늘 호출 = 데몬 기동 시드와 같은 함수(R35) — unit_count 합이 아니라 LLM 호출 수다.
    today: { calls: await todayLlmCalls(db, now), cap: llm.dailyCap ?? null },
    jobs,
    recent,
    kindsSince: week.since?.toISOString() ?? null,
    alertsKinds: new Set(alerts.map((a) => a.kind)).size,
    comparedAt: RECOMMENDATIONS.comparedAt,
    modelListRead: cache != null,
    modelListFetchedAt: cache?.fetchedAt ?? null,
    defaults: defaultsOf(cache, claude),
  };
}
