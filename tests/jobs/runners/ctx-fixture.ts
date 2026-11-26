/**
 * 잡 러너 테스트 공용 조립 — JobCtx 한 벌과 callLlm 목.
 *
 * 왜 따로 두나: 러너 여섯 파일의 테스트가 전부 같은 ctx를 만든다. 각자 복제하면 T1·T2가 정책 행 형상을
 * 바꿀 때 여섯 곳이 따로 깨진다 — 여기 한 곳만 tsc가 잡으면 된다(정책 값 자체는 러너가 거의 안 읽는다:
 * 공급자·모델은 callLlm이 이미 닫혀 있다는 것이 계약이라, ctx.policy를 읽는 러너는 judge의 perHour·수확 s2의 intervalDays뿐이다).
 */
import type { Db } from "@/db/client";
import type { JobId } from "@/jobs/ids";
import type { EffectiveJobPolicy, LlmPolicy } from "@/jobs/policy";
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

/** 실제 답한 값 — 기본은 claude:sonnet·high(폴백 아님). */
export const reply = (text: string, over: Partial<LlmReply> = {}): LlmReply =>
  ({ text, provider: "claude", model: "sonnet", effort: "high", fellBack: false, ...over });

type Step = LlmReply | (() => LlmReply | Promise<LlmReply>);

/** 답을 차례로 내주는 callLlm 목(마지막 답은 반복). 함수 스텝은 던질 수 있다(LimitError·고장 주입).
 *  프롬프트와 도구 인자를 기록한다 — "무엇이 몇 번 나갔나"가 러너 테스트의 관측 창이다. */
export function scriptedLlm(...steps: Step[]) {
  const calls: { prompt: string; allowedTools?: readonly string[]; strong?: boolean }[] = [];
  const fn: CallLlm = async (prompt, opts) => {
    calls.push({ prompt, allowedTools: opts.allowedTools, ...(opts.strong ? { strong: true } : {}) });
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    return typeof step === "function" ? step() : step;
  };
  return { fn, calls };
}

/** JobCtx — callLlm 기본값은 "불리면 안 되는 경로"(빈손·억제 테스트가 호출 0을 이걸로 증명한다). */
export function mkCtx(db: unknown, jobId: JobId, over: Partial<JobCtx> = {}): JobCtx & { logs: string[] } {
  const logs: string[] = [];
  return {
    db: db as Db,
    policy: jobPolicy(jobId),
    llm: LLM_POLICY,
    callLlm: async () => { throw new Error("callLlm이 불리면 안 되는 경로"); },
    embed: async () => [1, 0, 0],
    log: (m) => { logs.push(m); },
    shouldStop: () => false,
    manual: false,
    rateRemaining: Number.POSITIVE_INFINITY,
    ...over,
    logs,
  };
}
