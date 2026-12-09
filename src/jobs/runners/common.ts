/**
 * 러너 공용 조각 — LLM 호출 추적과 단위 결과 조립.
 *
 * 왜 호출을 감싸 세나: 구 러너는 공급자별 호출 수를 **모듈 상태**(llmCounters)에 쌓고 회차마다 0으로
 * 되돌렸다. 한 단위씩 도는 라운드로빈엔 회차가 없으니 단위마다 지역 집계를 만든다 — 키 이름
 * (llmClaude·llmCodex·llmAgy·llmFallbacks)은 기존 요약 칸 그대로라 이력 요약(summarizeRun)이 어휘를 새로 배울 필요가 없다.
 * 도장(stamp)은 **마지막으로 답한** 공급자·모델이다(설계 §1 — 폴백이 답해도 주 공급자 라벨이 남던 오류).
 * 종류별 기록(kinds — 설계 §6)도 같은 자리에서 센다: 호출이 답한 자리 하나에서 공급자별 호출 수와 종류별 칸을 같이 올리므로 종류별 calls의 합이 llmClaude + llmCodex + llmAgy와 어긋나지 않는다.
 * 호출이 실어 온 사용량(토큰 · 웹 검색 수 · 답한 모델 id — 설계 §8)도 그 자리에서 더한다(kind-tally.ts countCallUsage) — 값(달러)은 계산하지 않는다.
 *
 * provenance(replyLabel·replyModel·replyEffort)와 호출 집계(trackLlm·LlmCounters)는 **리포 한 벌**이다 —
 * 공급자 호출 모듈(jobs/llm-call.ts)·수확 러너·데몬은 이것을 import하고 같은 일을 하는 함수를 따로 두지
 * 않는다(두 벌이면 codex null 모델의 센티널 같은 작은 규칙이 조용히 갈린다).
 */
import { CODEX_DEFAULT_MODEL } from "@/db/schema";
import { AGY_DEFAULT_MODEL } from "@/jobs/llm-vocab";
import { CLI_DEFAULT } from "@/notes/claude-args";
import { providerLabel } from "@/notes/llm-provider";
import { ProviderPausedError, type LimitError } from "@/notes/llm-limit";
import { CALL_KIND_IDS, type CallKindId } from "@/jobs/call-kind-ids";
import { countCallUsage, emptyKindTally, type KindTallies, type KindTally } from "@/jobs/kind-tally";
import type { JobCtx, LlmReply, RoundResult, UnitResult } from "./types";

/** llmEscalated = 큰 모델로 다시 물은 수(callStrong — 2026-11-26). llmClaude+llmCodex+llmAgy의 부분집합(폴백처럼)이고, 0이면 싣지 않는다(요약 칸은 0을 안 싣는다 —
 *  다시 묻지 않은 잡의 counters 모양은 그대로). llmAgy = agy가 답한 호출 수(호출 종류 설계 §13.6) — 같은 규율로 0이면 싣지 않는다(agy를 안 쓰는 잡의 모양은 그대로). */
export type LlmCounters = { llmClaude: number; llmCodex: number; llmAgy?: number; llmFallbacks: number; llmEscalated?: number };

/** 모델 칸(job_runs.model·UnitResult.model) — null은 각 CLI 기본 센티널(providerLabel과 같은 규칙). */
export function replyModel(r: LlmReply): string {
  return r.model ?? (r.provider === "claude" ? CLI_DEFAULT : r.provider === "agy" ? AGY_DEFAULT_MODEL : CODEX_DEFAULT_MODEL);
}

/** 노트 provenance 라벨("claude:sonnet"·"codex:gpt-6.2-astra") — 형식의 정본은 providerLabel 한 벌. */
export function replyLabel(r: LlmReply): string {
  return providerLabel(r.provider, { model: r.provider === "claude" ? r.model : null, codexModel: r.provider === "codex" ? r.model : null, agyModel: r.provider === "agy" ? r.model : null });
}

/** effort 칸 — null(플래그 미전달)도 "그때의 선택"으로 남긴다(ingestNote meta.effort 계약). */
export function replyEffort(r: LlmReply): string {
  return r.effort ?? CLI_DEFAULT;
}

/** 단위(회차) 하나가 어떻게 끝났나 — 종류별 기록의 unitsFailed가 읽는다. failed만 실패다: blocked(한도 · 이미 정지 중이라 안 부른 막힘)는 대상 탓이 아니라 실패가 아니다(설계 §6). */
export type KindOutcome = "ok" | "failed" | "blocked";

/** 결과의 상태(UnitResult.status · RoundResult.status) → 종류별 기록의 결과. 러너가 결과를 낼 때 `kinds: llm.kinds(kindOutcomeOf(status))`로 쓴다 — 착지한 partial은 실패가 아니다. */
export function kindOutcomeOf(status: UnitResult["status"] | RoundResult["status"]): KindOutcome {
  return status === "failed" ? "failed" : status === "blocked" ? "blocked" : "ok";
}

/** 호출 추적 — 호출마다 **무엇을 묻나(호출 종류)**를 첫 인자로 받는다. 어느 공급자·모델·폴백으로 갈지는 종류의 정책이 정하고(callLlm = kind-caller.ts createKindCallLlm),
 *  호출 수는 종류를 가리지 않고 한 집계(공급자별 llmClaude·llmCodex·llmAgy·llmFallbacks)에 합하고, 같은 호출을 종류별로도 센다(kinds). */
export type LlmTracker = {
  call(kind: CallKindId, prompt: string, allowedTools?: readonly string[]): Promise<LlmReply>;
  /** 어려우면 큰 모델로 다시(2026-11-26) — 같은 프롬프트를 그 종류의 정책의 다시 물을 칸(escalation — 주 공급자의 전역 칸)으로. 조건(애매·없음·못 읽음)은
   *  잡마다 파서 옆에 두고, canEscalate(kind)가 false면 부르지 않는다. 센 수는 counters의 llmEscalated. */
  callStrong(kind: CallKindId, prompt: string, allowedTools?: readonly string[]): Promise<LlmReply>;
  /** 그 종류에 다시 물을 큰 모델이 따로 있나(JobCtx.callPolicies[kind].escalation). 종류마다 따로다 — 정리 노트 잡이 이어 붙이는 연결 제안은 연결 제안 종류의 칸을 본다. */
  canEscalate(kind: CallKindId): boolean;
  text(kind: CallKindId, prompt: string, allowedTools?: readonly string[]): Promise<string>;
  counters(): LlmCounters;
  /** 마지막으로 답한 공급자·모델 — 호출 전이면 빈 객체(지어내지 않는다). */
  stamp(): { provider?: string; model?: string };
  /**
   * 이 종류의 답을 끝내 못 읽었다고 알린다(n개) — 러너가 **파서 자리**에서 부른다: 큰 모델로 다시 물을 수 있는 종류는 다시 물은 뒤에도 파서가 못 읽었을 때(질문 하나의 최종 답이라 질문마다 한 번).
   * 파서가 못 읽은 답만이다 — 읽혔지만 칸을 비운 답 · 언어 문턱에 걸린 답은 아니다. 그 종류의 unreadable 칸이 올라갈 뿐 단위의 결과(unitsFailed)는 따로다(kinds). n ≤ 0은 아무것도 안 한다.
   */
  markUnreadable(kind: CallKindId, n?: number): void;
  /**
   * 이 추적기(= 단위 하나 · 또는 회차 하나)의 종류별 기록(호출 종류 설계 §6) — 단위 결과의 `kinds` 칸. **물은** 종류마다 한 칸: 그 종류로 답이 온 호출 수(calls) · 답한 공급자:모델별 수(byModel) ·
   * 큰 모델로 다시(escalated) · 폴백이 답한 수(fallbacks) · 못 읽은 답(unreadable — markUnreadable) · 답이 실어 온 사용량(tokens · toolUses — 못 낸 호출은 untracked · 실제로 답한 모델 id별 수 answeredIds)에,
   * 이 단위가 그 종류의 단위 1이라는 것(units 1)을 더하고, outcome이 failed면 실패 1(unitsFailed)을
   * **마지막으로 물은 종류**에만 더해 돌려준다(그 단위가 실패했을 때 돌던 종류 — 앞서 끝난 종류는 단위 1 · 실패 0). 호출 하나를 이 칸들과 counters가 같은 자리에서 세므로 종류별 calls의
   * 합 = llmClaude + llmCodex + llmAgy다. 답 없이 끝난 호출(한도 · 이미 정지 중이라 안 부른 막힘 · 실행 오류)은 calls에 안 들지만 그 종류를 물은 단위는 센다. 종류를 하나도 안 물었으면 빈 객체.
   * 부를 때마다 새 사본이다.
   */
  kinds(outcome: KindOutcome): KindTallies;
};

export function trackLlm(ctx: Pick<JobCtx, "callLlm" | "callPolicies">): LlmTracker {
  const counts = { llmClaude: 0, llmCodex: 0, llmFallbacks: 0 };
  let agy = 0;
  let escalated = 0;
  let last: LlmReply | null = null;
  /** 이 추적기가 물은 종류 → 그 종류로 답이 온 호출의 칸(단위 수 · 단위 실패는 kinds()가 채운다). */
  const asked = new Map<CallKindId, KindTally>();
  /** 마지막으로 물은 종류 — 단위가 실패했다면 그때 돌던 종류라 실패(unitsFailed)가 거기 선다. */
  let lastAsked: CallKindId | null = null;
  const tallyOf = (kind: CallKindId): KindTally => {
    let tally = asked.get(kind);
    if (tally == null) {
      tally = emptyKindTally();
      asked.set(kind, tally);
    }
    return tally;
  };
  const call = async (kind: CallKindId, prompt: string, allowedTools?: readonly string[], strong = false): Promise<LlmReply> => {
    // 답이 오기 전에 종류를 적는다 — 던진 호출도 이 단위가 그 종류를 물었다는 사실이다. 호출 수는 답이 온 뒤에만 센다.
    const tally = tallyOf(kind);
    lastAsked = kind;
    const r = await ctx.callLlm(kind, prompt, strong ? { allowedTools, strong: true } : { allowedTools });
    last = r;
    if (r.provider === "claude") counts.llmClaude++; else if (r.provider === "agy") agy++; else counts.llmCodex++;
    tally.calls++;
    const label = replyLabel(r);
    tally.byModel[label] = (tally.byModel[label] ?? 0) + 1;
    countCallUsage(tally, r.usage, r.answeredId); // 사용량도 같은 자리 — 답이 온 호출만 더한다(못 낸 호출은 untracked · 지어내지 않는다)
    if (r.fellBack) { counts.llmFallbacks++; tally.fallbacks++; }
    if (strong) { escalated++; tally.escalated++; }
    return r;
  };
  return {
    call: (kind, prompt, allowedTools) => call(kind, prompt, allowedTools),
    callStrong: (kind, prompt, allowedTools) => call(kind, prompt, allowedTools, true),
    canEscalate: (kind) => ctx.callPolicies[kind].escalation != null,
    text: async (kind, prompt, allowedTools) => (await call(kind, prompt, allowedTools)).text,
    counters: () => ({ llmClaude: counts.llmClaude, llmCodex: counts.llmCodex, ...(agy > 0 ? { llmAgy: agy } : {}), llmFallbacks: counts.llmFallbacks, ...(escalated > 0 ? { llmEscalated: escalated } : {}) }),
    stamp: () => {
      const l = last;
      return l == null ? {} : { provider: l.provider, model: replyModel(l) };
    },
    markUnreadable: (kind, n = 1) => { if (n > 0) tallyOf(kind).unreadable += n; },
    kinds: (outcome) => {
      const out: KindTallies = {};
      for (const kind of CALL_KIND_IDS) {
        const t = asked.get(kind);
        if (t != null) out[kind] = {
          ...t, byModel: { ...t.byModel }, tokens: { ...t.tokens }, toolUses: { ...t.toolUses }, answeredIds: { ...t.answeredIds },
          units: 1, unitsFailed: outcome === "failed" && kind === lastAsked ? 1 : 0,
        };
      }
      return out;
    },
  };
}

/** 한도 사유 한 줄 — 폴백 로그의 "한도(…)" 어휘와 같은 형식. */
export function limitReason(limit: LimitError): string {
  return `한도(${limit.provider}${limit.resetAt ? ` · 재설정 ${limit.resetAt.toISOString()}` : " · 재설정 미상"})`;
}

/**
 * 한도로 막힌 결과의 공급자 칸(단위·회차 결과가 같은 모양으로 쓴다) — 데몬이 provider·resetAt에서 `limit:<provider>`와 정지를 만든다(loop.ts limitOf). error는 사람이 읽는 문장이다.
 * 이미 정지 중이라 부르지 않은 막힘(ProviderPausedError — kind-caller.ts)은 한도가 아니라서 공급자 칸 없이 blocker "paused"로 말한다: 데몬이 정지를 다시 쓰지 않고(걸음 처음에 읽은 시각이라
 * 그 사이 [재개]나 더 늦은 정지를 낡은 값으로 덮는다) 이력에 가짜 한도 기록이 남지 않는다. 사유는 그 막힘이 이미 사람의 말로 지닌 문장(message)이다.
 */
export function blockedFields(limit: LimitError): { provider?: string; resetAt?: Date | null; error: string; blocker?: "paused" } {
  if (limit instanceof ProviderPausedError) return { error: limit.message, blocker: "paused" };
  return { provider: limit.provider, resetAt: limit.resetAt, error: limitReason(limit) };
}

/** 한도 단위 — 실패가 아니라 blocked(대상 억제 없음 · 공급자 정지는 데몬). 그 시점 집계를 싣는다 — kinds는 그 시점까지 이 단위가 부른 종류별 기록(`llm.kinds("blocked")` — 막힌 호출은 calls에 안 들고 실패도 아니다).
 *  공급자 칸·사유는 blockedFields 한 벌(한도면 provider·resetAt·한도 문장, 이미 정지 중이라 안 부른 막힘이면 blocker). */
export function blockedUnit(unitId: string, limit: LimitError, counters: Record<string, number>, kinds?: KindTallies): UnitResult {
  return { status: "blocked", unitId, counters, ...(kinds ? { kinds } : {}), ...blockedFields(limit) };
}

/** 빈손 — 대상이 없었다(억제·경합). unitId ""가 표지다(types.ts UnitResult 도크). */
export function emptyUnit(): UnitResult {
  return { status: "ok", unitId: "", counters: {} };
}
