/**
 * 러너 공용 조각 — LLM 호출 추적과 단위 결과 조립.
 *
 * 왜 호출을 감싸 세나: 구 러너는 공급자별 호출 수를 **모듈 상태**(llmCounters)에 쌓고 회차마다 0으로
 * 되돌렸다. 한 단위씩 도는 라운드로빈엔 회차가 없으니 단위마다 지역 집계를 만든다 — 키 이름
 * (llmClaude·llmCodex·llmFallbacks)은 기존 요약 칸 그대로라 이력 요약(summarizeRun)이 어휘를 새로 배울 필요가 없다.
 * 도장(stamp)은 **마지막으로 답한** 공급자·모델이다(설계 §1 — 폴백이 답해도 주 공급자 라벨이 남던 오류).
 *
 * provenance(replyLabel·replyModel·replyEffort)와 호출 집계(trackLlm·LlmCounters)는 **리포 한 벌**이다 —
 * 공급자 호출 모듈(jobs/llm-call.ts)·수확 러너·데몬은 이것을 import하고 같은 일을 하는 함수를 따로 두지
 * 않는다(두 벌이면 codex null 모델의 센티널 같은 작은 규칙이 조용히 갈린다).
 */
import { CODEX_DEFAULT_MODEL } from "@/db/schema";
import { CLI_DEFAULT } from "@/notes/claude-args";
import { providerLabel } from "@/notes/llm-provider";
import type { LimitError } from "@/notes/llm-limit";
import type { JobCtx, LlmReply, UnitResult } from "./types";

export type LlmCounters = { llmClaude: number; llmCodex: number; llmFallbacks: number };

/** 모델 칸(job_runs.model·UnitResult.model) — null은 각 CLI 기본 센티널(providerLabel과 같은 규칙). */
export function replyModel(r: LlmReply): string {
  return r.model ?? (r.provider === "claude" ? CLI_DEFAULT : CODEX_DEFAULT_MODEL);
}

/** 노트 provenance 라벨("claude:sonnet"·"codex:gpt-6-astra") — 형식의 정본은 providerLabel 한 벌. */
export function replyLabel(r: LlmReply): string {
  return r.provider === "claude"
    ? providerLabel("claude", { model: r.model, codexModel: null })
    : providerLabel("codex", { model: null, codexModel: r.model });
}

/** effort 칸 — null(플래그 미전달)도 "그때의 선택"으로 남긴다(ingestNote meta.effort 계약). */
export function replyEffort(r: LlmReply): string {
  return r.effort ?? CLI_DEFAULT;
}

export type LlmTracker = {
  call(prompt: string, allowedTools?: readonly string[]): Promise<LlmReply>;
  text(prompt: string, allowedTools?: readonly string[]): Promise<string>;
  counters(): LlmCounters;
  /** 마지막으로 답한 공급자·모델 — 호출 전이면 빈 객체(지어내지 않는다). */
  stamp(): { provider?: string; model?: string };
};

export function trackLlm(ctx: Pick<JobCtx, "callLlm">): LlmTracker {
  const counts: LlmCounters = { llmClaude: 0, llmCodex: 0, llmFallbacks: 0 };
  let last: LlmReply | null = null;
  const call = async (prompt: string, allowedTools?: readonly string[]): Promise<LlmReply> => {
    const r = await ctx.callLlm(prompt, { allowedTools });
    last = r;
    if (r.provider === "claude") counts.llmClaude++; else counts.llmCodex++;
    if (r.fellBack) counts.llmFallbacks++;
    return r;
  };
  return {
    call,
    text: async (prompt, allowedTools) => (await call(prompt, allowedTools)).text,
    counters: () => ({ ...counts }),
    stamp: () => {
      const l = last;
      return l == null ? {} : { provider: l.provider, model: replyModel(l) };
    },
  };
}

/** 한도 사유 한 줄 — 폴백 로그의 "한도(…)" 어휘와 같은 형식. */
export function limitReason(limit: LimitError): string {
  return `한도(${limit.provider}${limit.resetAt ? ` · 재설정 ${limit.resetAt.toISOString()}` : " · 재설정 미상"})`;
}

/** 한도 단위 — 실패가 아니라 blocked(대상 억제 없음 · 공급자 정지는 데몬). 그 시점 집계를 싣는다.
 *  error는 사람이 읽는 문장(limitReason)이다 — 데몬은 기계용 `limit:<provider>`를 provider 칸으로 만든다. */
export function blockedUnit(unitId: string, limit: LimitError, counters: Record<string, number>): UnitResult {
  return {
    status: "blocked", unitId, counters,
    provider: limit.provider, resetAt: limit.resetAt, error: limitReason(limit),
  };
}

/** 빈손 — 대상이 없었다(억제·경합). unitId ""가 표지다(types.ts UnitResult 도크). */
export function emptyUnit(): UnitResult {
  return { status: "ok", unitId: "", counters: {} };
}

export function isEmptyUnit(r: UnitResult): boolean {
  return r.unitId === "";
}
