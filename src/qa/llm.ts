/**
 * 웹(논문 질문·구절 해설)의 LLM 호출 — 데몬과 **같은 공급자 모듈·같은 정책 표**를 쓴다(2026-09-24 LLM 스택 통합).
 *
 * 왜: 옛 src/llm/*는 API 키 claude(키 없음 — 한 번도 못 씀)와 Ollama qwen3.5:9b(한국어 이탈 실측)였고, 데몬의 claude/codex
 * CLI + llm_policy와 두 벌이었다(스펙 §8 이월 "LLM 스택 통합"). 이제 텍스트 생성 경로는 이것 하나다.
 *
 * 규칙: 잡 덮어쓰기 없이 **전역 정책**(policy.ts globalCallPolicy) 그대로 — 잡이 아니라 호출 종류 열네 개에도 들지 않아(호출 종류 설계 §3)
 * 종류를 모르는 PolicyCall(runners/types.ts)로 그 정책 하나를 직접 부른다 · 공급자 정지는 데몬과 같은 routeProvider/routedPolicy
 * (둘 다 정지면 즉시 오류 — 사용자가 /status/jobs [재개]) · 한도 관찰은 pauseProvider로 정책 표에 적어 데몬도 그 공급자를
 * 피한다 · system 지시는 프롬프트 앞에 붙인다(codex exec는 system 칸이 없다 — 두 CLI를 한 모양으로) · 웹 호출은 데몬 메모리의
 * 시간당 링·일일 총량에 잡히지 않는다(의식적 — 사람이 누르는 단발 호출이라 예산 노브 밖) · 답은 `.text`만 쓴다 — 호출이 실어 온 사용량(usage · answeredId)은
 * 읽지 않는다(종류별 기록의 토큰 · 웹 검색 수는 잡의 호출만 센다 — 웹 질문은 종류 열네 개에 들지 않는다 · 호출 종류 설계 §8).
 */
import type { Db } from "@/db/client";
import { loadLlmPolicy, pauseProvider, globalCallPolicy, type EffectiveJobPolicy } from "@/jobs/policy";
import { routeProvider } from "@/jobs/scheduler";
import { routedPolicy } from "@/jobs/loop";
import { createLlmCaller, type LlmCallPolicy } from "@/jobs/llm-call";
import { execCommand, processRunEnv } from "@/jobs/llm-exec";
import type { PolicyCall } from "@/jobs/runners/types";

export type QaReply = { text: string; provider: string; model: string | null };
export type QaRequest = { system: string; prompt: string };
/** 질문·해설 모듈이 주입받는 호출 — 테스트는 목을 넘긴다. */
export type QaCall = (req: QaRequest) => Promise<QaReply>;

export type QaCallDeps = {
  /** 정책 → 호출(기본: createLlmCaller + 프로세스 실행 환경). 테스트 자리. */
  forPolicy?: (p: LlmCallPolicy) => PolicyCall;
  now?: () => Date;
  log?: (msg: string) => void;
};

/** system 지시 + 본문 프롬프트를 한 프롬프트로(두 CLI 공통 형상). */
export function composeQaPrompt(req: QaRequest): string {
  return `${req.system}\n\n${req.prompt}`;
}

export function createQaCall(db: Db, deps: QaCallDeps = {}): QaCall {
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? ((m: string) => console.log(`[qa-llm ${new Date().toISOString()}] ${m}`));
  const forPolicy = deps.forPolicy ?? ((p: LlmCallPolicy) =>
    createLlmCaller({
      exec: execCommand,
      run: processRunEnv(),
      log,
      // 폴백이 답해 성공해도 주 공급자의 한도는 정책 표에 적는다 — 데몬의 다음 걸음이 그 공급자를 피한다(R2·R25).
      onLimit: (e) => { void pauseProvider(db, e.provider, e.resetAt).catch((err) => log(`한도 기록 실패: ${String(err)}`)); },
    }).forPolicy(p));
  return async (req) => {
    const llm = await loadLlmPolicy(db);
    const base = globalCallPolicy(llm);
    const at = now();
    const routed = routeProvider(base, { claude: llm.pausedClaudeUntil, codex: llm.pausedCodexUntil }, at);
    if (routed == null) {
      throw new Error(
        `LLM 공급자가 한도로 정지 중입니다(${base.provider}${base.fallback && base.fallbackProvider ? `·${base.fallbackProvider}` : ""}) — 잡 관리(/status/jobs)에서 재개하거나 재설정 시각까지 기다리세요`,
      );
    }
    const policy = routedPolicy(base, llm, routed, at);
    const reply = await forPolicy(policy)(composeQaPrompt(req), {});
    return { text: reply.text, provider: reply.provider, model: reply.model };
  };
}

// 타입만 재수출 — 질문·해설 모듈이 정책 형상을 몰라도 되게.
export type { EffectiveJobPolicy };
