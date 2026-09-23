/**
 * 공급자 호출 한 벌(실행 구조 리뉴얼 §3·§4 · Task 5) — 데몬 스크립트에 살던 callProvider의 이사판.
 * 이름은 createLlmCaller(deps).forPolicy(...)다(판정 R6 — callProvider 이름 폐기).
 *
 * 왜 옮기나: 스크립트 안의 호출은 테스트가 못 닿는다. 그 사이에 결함 둘이 숨어 있었다(§1 실측) —
 * ① 폴백이 답해도 노트·요약의 model이 **주 공급자 라벨**로 기록됐다(누가 썼는지 거짓말).
 * ② effort 칸이 공용이라 claude 어휘("max")가 codex `model_reasoning_effort`로 그대로 갔다.
 * 그래서 호출 결과를 문자열이 아니라 LlmReply {text, provider, model, effort, fellBack}로 돌려주고,
 * 칸은 공급자별(ProviderSlot)로 조립한다: 주 칸 = 잡의 유효 정책, 폴백 칸 = 보조 공급자의 **전역** 칸.
 *
 * 폴백 칸의 원천은 유효 정책의 fallbackProvider·fallbackModel·fallbackEffort다 — 정책 해석(policy.ts
 * resolveJobPolicy)이 "폴백이면 반대편 공급자, 그 공급자의 전역 모델·effort"를 이미 풀어 싣는다(T2 수정 라운드).
 * 여기서 전역 정책을 다시 읽어 같은 규칙을 한 번 더 두면 두 벌이 된다 — 라우팅(scheduler.routeProvider)도
 * 같은 fallbackProvider를 원천으로 읽는다.
 *
 * 형상의 정본은 여기가 아니다: LlmReply·CallLlm은 Task 4 (T4a) runners/types.ts 한 벌이고(판정 R28),
 * provenance 라벨(replyLabel·replyEffort)·호출 집계(trackLlm)도 runners/common.ts 한 벌이다 — 이 파일은
 * 그 형상을 **구현**만 한다. 두 벌이면 readonly 칸 하나로 타입이 갈라지고 집계가 두 번 더해진다.
 *
 * 순수 조립 + 실행 주입: 명령 1회 실행(execFileSync·임시 파일·한도 판정 입구)은 데몬이 exec로 넘긴다.
 * 폴백 규칙은 llm-fallback.ts, 인자 조립은 llm-provider.ts/claude-args.ts 그대로다(바이트 동일 계약 유지).
 * 허용 어휘 표(CLAUDE_MODELS·CLAUDE_EFFORTS·CODEX_MODELS·CODEX_EFFORTS)는 Task 2가 둔 한 벌(jobs/llm-vocab.ts,
 * llm-provider.ts가 재수출).
 */
import { CODEX_DEFAULT_MODEL, type LlmProvider } from "@/db/schema";
import {
  buildProviderCommand, CLAUDE_MODELS, CLAUDE_EFFORTS, CODEX_MODELS, CODEX_EFFORTS,
  type ProviderCommand,
} from "@/notes/llm-provider";
import { runWithFallback } from "@/notes/llm-fallback";
import { asLimitError, type LimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";
import { limitReason } from "@/jobs/runners/common";
import type { EffectiveJobPolicy } from "@/jobs/policy";
import type { CallLlm, LlmReply } from "@/jobs/runners/types";

/** 한 공급자에게 넘길 칸. 값은 이미 그 공급자의 어휘 안에 있다(slotFor가 보증). */
export type ProviderSlot = { provider: LlmProvider; model: string | null; effort: string | null };
export type LlmCallSpec = { primary: ProviderSlot; secondary: ProviderSlot | null };

/** 호출 조립이 읽는 유효 정책의 칸 — 주 칸 넷 + 폴백 칸 셋. */
export type LlmCallPolicy = Pick<
  EffectiveJobPolicy,
  "provider" | "fallback" | "model" | "effort" | "fallbackProvider" | "fallbackModel" | "fallbackEffort"
>;

function inVocab(v: string | null, vocab: readonly string[]): string | null {
  return v != null && vocab.includes(v) ? v : null;
}

/** 공급자별 칸 조립. 어휘 밖 값은 **떨군다**(null = 플래그 미전달) — 정책 검증(Task 2 validate*)이 1차
 *  관문이고(허용 밖 값은 저장 거부 — R7) 여기는 2차 방어다: 저장 경로 밖에서 들어온 값 하나가 그 공급자의
 *  **모든** 호출을 CLI 인자 오류로 죽이는 것보다 CLI 기본으로 답하고 기록(reply.effort=null)이 그 사실을
 *  말하는 편이 낫다. codex 모델 null → CODEX_DEFAULT_MODEL: buildProviderCommand가 어차피 그 값을 -m으로
 *  넘긴다 — 기록도 "실제로 넘긴 값"이어야 한다. */
export function slotFor(provider: LlmProvider, model: string | null, effort: string | null): ProviderSlot {
  if (provider === "claude") {
    return { provider, model: inVocab(model, CLAUDE_MODELS), effort: inVocab(effort, CLAUDE_EFFORTS) };
  }
  return { provider, model: inVocab(model, CODEX_MODELS) ?? CODEX_DEFAULT_MODEL, effort: inVocab(effort, CODEX_EFFORTS) };
}

/** 잡의 유효 정책 → 주/폴백 칸. 잡 덮어쓰기(model·effort)는 주 칸에만 먹는다 — 덮어쓰기는 "이 잡의
 *  공급자"에 대한 선택이지 보조 공급자에 대한 선택이 아니다(§4 J3). 폴백 칸은 정책이 푼 보조 공급자의
 *  전역 칸이다. fallback이 꺼져 있으면 폴백 칸이 남아 있어도 보조 없음 — 라우팅된 정책(Task 7 routedPolicy)은
 *  폴백 칸을 그대로 펼친 채 fallback만 끈다. */
export function llmCallSpec(p: LlmCallPolicy): LlmCallSpec {
  const primary = slotFor(p.provider, p.model, p.effort);
  if (!p.fallback || p.fallbackProvider == null) return { primary, secondary: null };
  return { primary, secondary: slotFor(p.fallbackProvider, p.fallbackModel, p.fallbackEffort) };
}

/** 실행 환경(데몬이 채운다). outputFile은 명령마다 새 경로(codex -o 임시 파일). */
export type LlmRunEnv = {
  cwd: string; isWin: boolean; codexExecutable: string | null; env: NodeJS.ProcessEnv; outputFile: () => string;
};

/** 칸 하나 → 명령. buildProviderCommand의 model(claude 전용)·codexModel(codex 전용) 두 칸에 공급자별로
 *  나눠 넣는다 — 한 칸 값이 다른 CLI로 새지 않는다. */
export function buildSlotCommand(
  slot: ProviderSlot, prompt: string, allowedTools: readonly string[] | undefined, run: LlmRunEnv,
): ProviderCommand {
  return buildProviderCommand(slot.provider, prompt, {
    model: slot.provider === "claude" ? slot.model : null,
    codexModel: slot.provider === "codex" ? slot.model : null,
    effort: slot.effort, allowedTools, cwd: run.cwd, outputFile: run.outputFile(),
    isWin: run.isWin, codexExecutable: run.codexExecutable, env: run.env,
  });
}

export type LlmCallDeps = {
  /** 명령 1회 실행 — 텍스트 반환, 실패는 throw(한도면 LimitError, provider = cmd.provider). */
  exec: (cmd: ProviderCommand) => string;
  run: LlmRunEnv;
  log: (msg: string) => void;
  /** 관찰한 한도 전부(판정 R25 — 시그니처 정본). **폴백이 답해 호출이 성공해도** 주 공급자의 한도는
   *  여기로 온다 — 안 그러면 다음 호출도 막힌 주 공급자를 먼저 두드린다. 호출이 던지는 LimitError
   *  (러너의 blocked 판정)와는 별개 통로. 받는 쪽은 e.provider·e.resetAt(null = 재설정 미상)을 읽는다. */
  onLimit: (e: LimitError) => void;
};

/** 폴백 로그에 실을 주 공급자 실패 사유 — stderr 우선, **뒤** 300자, 한 줄(구 러너 규칙 그대로:
 *  codex는 결정적 `Error:` 줄 앞에 배너를 찍고, execFileSync message는 긴 명령줄로 300자를 채운다). */
function primaryFailureReason(e: unknown): string {
  const stderr = (e as { stderr?: unknown } | null)?.stderr;
  const detail = stderr == null ? "" : String(stderr).trim().replace(/\s*\r?\n\s*/g, " | ");
  return detail !== "" ? detail.slice(-300) : formatRunError(e);
}

export type LlmCaller = {
  call(spec: LlmCallSpec, prompt: string, allowedTools?: readonly string[]): LlmReply;
  /** 잡의 유효 정책(데몬이 라우팅까지 마친 것)을 닫은 CallLlm — JobCtx.callLlm 자리. */
  forPolicy(p: LlmCallPolicy): CallLlm;
};

/** 프로세스당 1개. 상태는 "보조 조립 불가 경고 1회" 빗장뿐이다(원인이 환경 사실이라 호출마다 같은 줄). */
export function createLlmCaller(deps: LlmCallDeps): LlmCaller {
  let secondaryBuildWarned = false;

  function call(spec: LlmCallSpec, prompt: string, allowedTools?: readonly string[]): LlmReply {
    const primary = buildSlotCommand(spec.primary, prompt, allowedTools, deps.run);
    let secondary: ProviderCommand | null = null;
    if (spec.secondary) {
      // 보조 조립 실패(codex CLI 미설치 등)는 이 호출을 죽일 사유가 아니다 — 주 공급자만으로 간다.
      try { secondary = buildSlotCommand(spec.secondary, prompt, allowedTools, deps.run); }
      catch (e) {
        if (!secondaryBuildWarned) {
          secondaryBuildWarned = true;
          deps.log(`폴백 공급자 조립 불가(${spec.secondary.provider}): ${formatRunError(e)} — 주 공급자만(1회만 알림)`);
        }
      }
    }
    // 폴백 로그에 "주가 왜 죽었나"를 싣기 위한 관찰. 판정은 runWithFallback·llm-limit에 두고 여기는 적기만 한다.
    let primaryFailure: string | null = null;
    const exec = (cmd: ProviderCommand): string => {
      try {
        const out = deps.exec(cmd);
        if (cmd === primary && out.trim() === "") primaryFailure = "빈 응답";
        return out;
      } catch (e) {
        const limit = asLimitError(e);
        if (limit) deps.onLimit(limit);
        if (cmd === primary) primaryFailure = limit ? limitReason(limit) : primaryFailureReason(e);
        throw e;
      }
    };
    const r = runWithFallback(primary, secondary, exec);
    // 어느 칸이 답했는지는 명령 동일성으로 안다(라벨 문자열을 파싱하지 않는다).
    const slot = r.used === primary || spec.secondary == null ? spec.primary : spec.secondary;
    if (r.fellBack) {
      // "성공"이 아니라 "응답" — 보조의 빈 문자열도 그대로 반환하는 계약(llm-fallback §5).
      deps.log(`폴백: ${primary.label} 실패(${primaryFailure ?? "사유 미상"}) → ${r.used.label} 응답`);
    }
    return { text: r.text, provider: slot.provider, model: slot.model, effort: slot.effort, fellBack: r.fellBack };
  }

  return {
    call,
    forPolicy(p) {
      const spec = llmCallSpec(p);
      return async (prompt, opts) => call(spec, prompt, opts.allowedTools);
    },
  };
}
