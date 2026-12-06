/**
 * 잡 러너 테스트 공용 조립 — JobCtx 한 벌과 callLlm 목.
 *
 * 왜 따로 두나: 러너 여섯 파일의 테스트가 전부 같은 ctx를 만든다. 각자 복제하면 T1·T2가 정책 행 형상을
 * 바꿀 때 여섯 곳이 따로 깨진다 — 여기 한 곳만 tsc가 잡으면 된다(정책 값 자체는 러너가 거의 안 읽는다:
 * 공급자·모델은 callLlm이 이미 닫혀 있다는 것이 계약이라, ctx.policy를 읽는 러너는 judge의 perHour·수확 s2의 intervalDays뿐이고,
 * 종류별 정책(ctx.callPolicies)에서는 다시 물을 칸 하나만 읽는다 — callPolicies() 기본은 모든 종류가 꺼짐, escalating(...종류)로 켠다).
 */
import type { Db } from "@/db/client";
import type { KindPolicyRow } from "@/db/schema";
import { CALL_KIND_IDS, type CallKindId } from "@/jobs/call-kind-ids";
import { CALL_KINDS } from "@/jobs/call-kinds";
import type { JobId } from "@/jobs/ids";
import type { EffectiveCallPolicy, EffectiveJobPolicy, JobPolicyRow, LlmPolicy } from "@/jobs/policy";
import type { CallLlm, JobCtx, LlmReply } from "@/jobs/runners/types";

export const LLM_POLICY: LlmPolicy = {
  id: "default", provider: "claude", fallback: true,
  claudeModel: null, claudeEffort: null, codexModel: null, codexEffort: null,
  windowStartHour: 0, windowEndHour: 0, dailyCap: null,
  pausedClaudeUntil: null, pausedCodexUntil: null, updatedAt: new Date("2026-09-23T00:00:00Z"),
};

export function jobPolicy(jobId: JobId, over: Partial<EffectiveJobPolicy> = {}): EffectiveJobPolicy {
  return {
    jobId, enabled: true, perHour: null, intervalDays: null,
    provider: "claude", fallback: true, model: null, effort: null,
    fallbackProvider: "codex", fallbackModel: null, fallbackEffort: null, escalation: null, manualRequestedAt: null,
    ...over,
  };
}

const SAVED = new Date("2026-12-05T07:03:00Z");
/** job_policy 행 한 줄 — 칸을 다 비운 기본(행이 없는 것과 같이 풀린다). over로 덮는다(resolveCallPolicies · resolveJobPolicies에 넘기는 재료). */
export function jobRow(jobId: JobId, over: Partial<JobPolicyRow> = {}): JobPolicyRow {
  return {
    jobId, enabled: true, perHour: null, intervalDays: null, provider: null, model: null, effort: null,
    fallbackProvider: null, fallbackModel: null, fallbackEffort: null, manualRequestedAt: null, updatedAt: SAVED, ...over,
  };
}
/** llm_kind_policy 행 한 줄 — 칸을 다 비운 기본. over로 덮는다. */
export function kindRow(kindId: CallKindId, over: Partial<KindPolicyRow> = {}): KindPolicyRow {
  return { kindId, provider: null, model: null, effort: null, fallbackProvider: null, fallbackModel: null, fallbackEffort: null, updatedAt: SAVED, ...over };
}

/** 호출 종류 전부의 유효 정책 — 기본은 모든 종류가 claude 주 · codex 폴백 · "다시 물을 큰 모델 없음"(escalation null)이라 러너 테스트는 한 번만 묻는다.
 *  over[kind]로 그 종류의 칸을 덮는다(큰 모델로 다시를 켜려면 escalating). 러너가 읽는 칸은 escalation 하나(trackLlm.canEscalate)다 — 호출은 callLlm 목이 받는다. */
export function callPolicies(over: Partial<Record<CallKindId, Partial<EffectiveCallPolicy>>> = {}): Record<CallKindId, EffectiveCallPolicy> {
  return Object.fromEntries(CALL_KIND_IDS.map((kind) => [kind, {
    kind, home: CALL_KINDS[kind].home,
    primary: { provider: "claude", model: null, effort: null, source: "default" },
    fallback: { provider: "codex", model: null, effort: null, source: "default" },
    escalation: null, unusableRecommendation: null,
    ...over[kind],
  }])) as Record<CallKindId, EffectiveCallPolicy>;
}

/** 큰 모델로 다시가 켜진 종류들 — 그 종류의 canEscalate가 참이다(나머지는 callPolicies 기본값). */
export function escalating(...kinds: CallKindId[]): Record<CallKindId, EffectiveCallPolicy> {
  const p = callPolicies();
  for (const k of kinds) p[k] = { ...p[k], escalation: { model: null, effort: null } };
  return p;
}

/** 실제 답한 값 — 기본은 claude:sonnet·high(폴백 아님). */
export const reply = (text: string, over: Partial<LlmReply> = {}): LlmReply =>
  ({ text, provider: "claude", model: "sonnet", effort: "high", fellBack: false, ...over });

type Step = LlmReply | (() => LlmReply | Promise<LlmReply>);

/** 답을 차례로 내주는 callLlm 목(마지막 답은 반복). 함수 스텝은 던질 수 있다(LimitError·고장 주입).
 *  호출 종류·프롬프트·도구 인자를 기록한다 — "무엇이 몇 번 나갔나"가 러너 테스트의 관측 창이다. kindsCalled = 부른 종류를 부른 순서대로(한 단위가 무엇을 물었나). */
export function scriptedLlm(...steps: Step[]) {
  const calls: { kind: CallKindId; prompt: string; allowedTools?: readonly string[]; strong?: boolean }[] = [];
  const fn: CallLlm = async (kind, prompt, opts) => {
    calls.push({ kind, prompt, allowedTools: opts.allowedTools, ...(opts.strong ? { strong: true } : {}) });
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    return typeof step === "function" ? step() : step;
  };
  return { fn, calls, get kindsCalled(): CallKindId[] { return calls.map((c) => c.kind); } };
}

/** JobCtx — callLlm 기본값은 "불리면 안 되는 경로"(빈손·억제 테스트가 호출 0을 이걸로 증명한다). */
export function mkCtx(db: unknown, jobId: JobId, over: Partial<JobCtx> = {}): JobCtx & { logs: string[] } {
  const logs: string[] = [];
  return {
    db: db as Db,
    policy: jobPolicy(jobId),
    llm: LLM_POLICY,
    callLlm: async () => { throw new Error("callLlm이 불리면 안 되는 경로"); },
    callPolicies: callPolicies(),
    embed: async () => [1, 0, 0],
    log: (m) => { logs.push(m); },
    shouldStop: () => false,
    manual: false,
    rateRemaining: Number.POSITIVE_INFINITY,
    ...over,
    logs,
  };
}
