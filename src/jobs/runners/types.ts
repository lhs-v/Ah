/**
 * 잡 러너 계약(실행 구조 리뉴얼 · 설계 §2·§3) — 레지스트리(registry.ts)·데몬(scripts/note-run.ts)·공급자 호출
 * (jobs/llm-call.ts)·수확 러너(runners/harvest.ts)가 함께 무는 타입 **한 벌**. 같은 이름을 다른 파일에 다시
 * 선언하지 않는다 — 두 벌이면 readonly 한 글자(allowedTools)만 갈려도 strictFunctionTypes가 대입을 막는다.
 * 값이 없다(import type만) — 화면은 registry-meta.ts만 보고 이 파일은 서버(러너·데몬) 전용이다.
 *
 * 왜 단위(UnitResult)와 회차(RoundResult)를 가르나: 즉시·배치 잡은 스케줄러가 **한 단위마다** 재판정해야
 * 라운드로빈이 성립한다(설계 §1 — 노트 백로그가 틱을 가져가 배치·큐레이션을 굶기던 자리). 주기 잡·큐레이션은
 * 회차 자체가 의미 단위라(묶음별 호출 · 수확 배치) 쪼개면 계약이 깨진다.
 * 디스패치 규칙: **runRound가 있으면 회차, 없으면 runOne** — mode가 아니라 러너 형상이 가른다(구 judge는 batch면서 runRound였다).
 *
 * 러너는 예외로 말하지 않는다: 한도는 `status:"blocked"` 값(공급자·재설정 시각을 싣고), 그 밖의 실패는
 * `status:"failed"` 값이다. 정지(pauseProvider)·이력(job_runs)은 데몬이 이 값을 보고 한다 — 러너가
 * 정책 표를 직접 쓰면 "정지는 한 자리"라는 규율이 러너 수만큼 갈린다(구 blockOnLimit이 네 입구를 하나로
 * 모았던 이유와 같다).
 */
import type { Db } from "@/db/client";
import type { JobRunStatus, LlmProvider } from "@/db/schema";
import type { CallKindId } from "@/jobs/call-kind-ids";
import type { CallUsage } from "@/jobs/call-usage";
import type { JobId } from "@/jobs/ids";
import type { KindTallies } from "@/jobs/kind-tally";
import type { JobMeta } from "@/jobs/registry-meta";
import type { EffectiveCallPolicy, EffectiveJobPolicy, LlmPolicy } from "@/jobs/policy";

/** LLM 호출 1회의 결과 — **실제로 답한** 공급자·모델·effort(폴백이면 보조 쪽 값).
 *  실전 생산자는 jobs/llm-call.ts의 `createLlmCaller(deps).forPolicy(policy)`가 돌려주는 PolicyCall이다(폴백 칸은
 *  유효 정책이 이미 싣고 있어 인자는 정책 하나 — 데몬이 정지 라우팅·폴백 닫기(loop.ts routedCallPolicy)까지 마친 것).
 *  model·effort null = 각 CLI 기본(플래그 미전달) — 라벨은 common.ts replyLabel이 센티널로 채운다.
 *  usage = 그 호출이 쓴 토큰 · 웹 검색 수(CLI가 낸 값 그대로 — 호출 종류 설계 §8) · 못 냈으면 null(0을 지어내지 않는다 — 집계의 untracked).
 *  answeredId = CLI가 알려 준 **실제로 답한 모델 id**(claude 봉투 — 안 주면 null · codex는 늘 null). model은 요청한 칸(별칭 sonnet 따위)이고 answeredId는 그 별칭이 지금 가리키는 모델이다. */
export type LlmReply = {
  text: string;
  provider: LlmProvider;
  model: string | null;
  effort: string | null;
  fellBack: boolean;
  usage: CallUsage | null;
  answeredId: string | null;
};

/** 호출 한 번의 옵션. allowedTools는 호출하는 쪽의 도구 선언이 그대로 흐른다(undefined = 도구 플래그 없음 — 검증 호출은 종류 선언 call-kinds.ts allowedToolsFor ·
 *  절 보강은 run-enrich.ts enrichAllowedTools). readonly인 이유: 선언처가 readonly 배열이고, 공급자 조립(ProviderOpts.allowedTools)도 readonly를 받는다.
 *  strong = 어려우면 큰 모델로 다시(2026-11-26) — 정책의 다시 물을 칸(escalation)으로 부른다(없으면 정책의 칸 그대로 — llm-call forPolicy). */
export type CallOpts = { allowedTools?: readonly string[]; strong?: boolean };

/** 정책 하나(공급자·모델·effort·폴백·다시 물을 칸)를 이미 닫은 호출 — **종류를 모른다.** createLlmCaller(...).forPolicy(policy)가 돌려준다. 잡이 아닌 호출
 *  (웹 논문 질문·구절 해설 — src/qa/llm.ts, 호출 종류 열네 개에 들지 않는다 — 설계 §3)는 전역 정책 하나로 이것을 직접 부르고, 잡은 종류마다 이것으로 잇는다(CallLlm). */
export type PolicyCall = (prompt: string, opts: CallOpts) => Promise<LlmReply>;

/** 호출 종류(호출 종류 설계 §3 — 잡 아래 한 단계, 무엇을 묻나)를 받아 그 종류의 유효 정책으로 가는 호출 — JobCtx.callLlm 자리. 데몬이 한 걸음마다
 *  kind-caller.ts createKindCallLlm으로 만든다(종류 칸 → 집 잡 칸 → 추천표 → 전역 칸으로 푼 정책에 정지를 건 값). */
export type CallLlm = (kind: CallKindId, prompt: string, opts: CallOpts) => Promise<LlmReply>;

export type JobCtx = {
  db: Db;
  /** 이 잡의 유효 정책(전역 상속 해석 뒤) — 러너가 읽는 칸은 하나뿐이다: 수확 잡의 intervalDays(회차 크기에 곱한다 — harvest.ts
   *  intervalOf. 낡음 기준은 2026-10-25부터 정책이 아니라 목표 최대 나이 — coverage.ts dueCutoff). 공급자·모델·폴백은 callLlm이 이미 닫혀 있다. */
  policy: EffectiveJobPolicy;
  llm: LlmPolicy;
  callLlm: CallLlm;
  /** 종류마다 정지를 건 유효 호출 정책(kind-caller.ts routedCallPolicies) — 러너가 읽는 칸은 다시 물을 칸(escalation) 하나다(common.ts trackLlm.canEscalate(kind)).
   *  공급자·모델·폴백은 callLlm이 같은 정책으로 이미 닫혀 있다. 쓸 공급자가 없는 종류는 큰 모델로 다시만 끈 원래 정책이다(그 종류의 호출은 막힘으로 끝난다).
   *  호출을 안 하는 컨텍스트(데몬 입력 조립·웹 상태 표의 hasWork)도 채워야 하는 필수 칸이다 — 빠지면 큰 모델로 다시가 조용히 꺼진다. */
  callPolicies: Record<CallKindId, EffectiveCallPolicy>;
  /** mxbai 임베딩(Ollama) — 큐레이션 전용. */
  embed: (text: string) => Promise<number[]>;
  log: (msg: string) => void;
  /** 종료 신호(SIGINT/SIGTERM) — 진행 중 호출은 마치고 남은 일은 다음 기동이 잇는다. */
  shouldStop: () => boolean;
  /** 수동 `run:<jobId>` — 단위 억제를 무시하고 지금 다시 해 본다("지금 다시"는 사람의 명시다). */
  manual: boolean;
  /** 이 잡의 시간당 링 잔여(데몬 메모리 — state.ts rateRemainingOf가 채운다. perHour 없는 잡은 Infinity).
   *  회차 크기를 min(perHour, 잔여)로 잘라야 하는 배치 회차 러너용(구 judge가 읽었다 — 2026-09-24 은퇴 뒤 소비 러너 0, 계약은 존치).
   *  즉시·배치 단위 잡은 한 걸음 = 1단위라 무시한다(판정이 잔여 0이면 고르지 않는다). 웹 hasWork 컨텍스트는 Infinity. */
  rateRemaining: number;
};

export type UnitResult = {
  /** partial = 단위 자체는 착지했지만 곁일 일부가 실패했다(verify의 auto 버킷 실패 — 백오프 없이 다음 틱).
   *  데몬은 partial을 failed로 세지 않는다(JobRunStatus 어휘 그대로). */
  status: "ok" | "partial" | "failed" | "blocked";
  /** 처리한 단위의 식별자(논문 id·`kind/slug`·`name/label`). **빈 문자열 = 빈손**(대상 없음) — 상한·이력에 세지 않는다. */
  unitId: string;
  /** 요약 재료 — **전부 숫자**, 키 어휘는 잡마다 현행 요약 칸 그대로(doneA·deposited·targetsD·vCreated…).
   *  LLM 호출 수(llmClaude·llmCodex·llmAgy·llmFallbacks)도 여기 한 곳에만 싣는다 — 데몬은 따로 세어 더하지 않는다
   *  (두 원천이면 요약·일일 총량이 2배가 된다). */
  counters: Record<string, number>;
  /** 실제 답한 공급자(blocked면 한도 난 공급자 — 데몬이 `limit:<provider>`와 정지를 여기서 만든다). */
  provider?: string;
  model?: string;
  error?: string;
  /** blocked 전용 — LimitError.resetAt(못 읽었으면 null). 데몬 pauseProvider의 until 재료. */
  resetAt?: Date | null;
  /** 공급자 한도가 **아닌** 막힘(blocked)의 원인 — 단위 잡은 "paused"뿐(RoundResult.blocker와 같은 뜻): 쓸 공급자가 이미 정지 중이라 호출하지 않았다(ProviderPausedError — 판정 뒤 정지가 바뀐 경합).
   *  있으면 데몬은 이 blocked로 정지를 쓰지 않고(limit 없음 — 걸음 처음의 낡은 정지 시각이 그 사이의 [재개]를 덮지 않게) 기록도 한도 요약 칸(blockedReason·resetAt)을 건드리지 않는다. provider·resetAt은 비운다. */
  blocker?: "paused";
  /** 이 단위가 부른 종류별 기록(호출 종류 설계 §6) — 러너가 호출 추적기(common.ts trackLlm.kinds)로 낸다. 호출 수는 counters의 llmClaude·llmCodex·llmAgy와 **같은 호출**이라
   *  종류별 calls의 합이 그 합과 같고(kind-tally.ts), 묶음 행이 단위마다 더한다(run-record.ts recordUnitEnd). 종류를 하나도 안 물은 단위(auto 버킷만 · 호출 전에 던짐)는 싣지 않거나 빈 칸이다. */
  kinds?: KindTallies;
};

export type RoundResult = {
  status: JobRunStatus;
  /** 그 회차의 단위 수(curate = calls · 구 judge = judged) — 시간당 링·이력 재료. 일일 총량은 counters의 LLM 키다. */
  unitCount: number;
  counters: Record<string, number>;
  provider?: string;
  model?: string;
  /** 회차 전체를 멈춘 사유(partial·failed·blocked) — 기록은 summary.error("오류:"). */
  error?: string;
  /** 회차는 끝났지만 그 안에서 **격리해 건너뛴** 실패의 사유(curate 임베딩 건너뜀 — embed-fix). 기록은
   *  summary.lastError("마지막 실패:") — 버킷 행의 단위 실패 사유와 같은 칸이다(error는 행 전체 예외 전용). */
  lastError?: string;
  resetAt?: Date | null;
  /**
   * 공급자 한도가 **아닌** 막힘(blocked)의 원인 — "embed"(임베딩 서버 Ollama 연결 안 됨 — curate, 2026-10-19 B4) · "paused"(쓸 공급자가 이미 정지 중이라 호출하지 않았다 — UnitResult.blocker와 같은 뜻).
   * 있으면 데몬은 이 blocked로 LLM 공급자를 정지하지 않고(limit 없음), 기록은 "embed"면 summary.blockedReason `embed:ollama` + error(사유) · "paused"면 error(사유)뿐이고,
   * "embed"의 백오프는 partial과 같은 1단계 대기(backoff.ts — 서버가 뜰 때까지 30초마다 회차를 다시 열지 않게)다. "paused"는 대기를 따로 두지 않는다 — 잡 판정(scheduler blockingProvider)이 정지가
   * 끝날 때까지 이 잡을 고르지 않는다. 둘 다 실패가 아니다(연속 실패를 늘리지 않는다).
   */
  blocker?: "embed" | "paused";
  /** 이 회차가 부른 종류별 기록 — UnitResult.kinds와 같은 뜻이고, 회차 하나가 한 단위다(회차 행 summary.kinds에 그대로 실린다 — run-record.ts closeRound). */
  kinds?: KindTallies;
};

/** 러너 쪽 절반 — 레지스트리가 JobMeta와 합쳐 JobDef가 된다. 수확 러너(runners/harvest.ts)도
 *  `satisfies Record<HarvestJobId, JobRunners>`로 이 형상을 만족시킨다. */
export type JobRunners = {
  /** 지금 처리 가능한 단위 수(0이면 판정에서 빠진다 — 순서 의존의 대체). 읽기 전용이어야 한다.
   *  JobMeta.cheapBacklog=true인 잡은 싼 SQL count여야 한다 — 웹 상태 표가 렌더마다 부른다. */
  hasWork(ctx: JobCtx): Promise<number>;
  runOne?(ctx: JobCtx): Promise<UnitResult>;
  runRound?(ctx: JobCtx): Promise<RoundResult>;
};

export type JobDef = JobMeta & JobRunners;

export type HarvestJobId = Extract<JobId, "cwc" | "github" | "conferences" | "s2" | "authors" | "rebuild" | "citations.snapshot">;
