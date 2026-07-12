import { claudeProvider } from "./claude";
import { ollamaProvider } from "./ollama";
import type { LlmProvider } from "./types";

export type LlmTask = "qa" | "wiki" | "milestone" | "insight";

export function getProvider(task: LlmTask): LlmProvider {
  // 호출 시점에 env를 읽는다(vi.stubEnv 호환). Record는 LlmTask 멤버 누락 시 컴파일 에러 — 새 task 추가 시 강제 갱신.
  const envKey: Record<LlmTask, string | undefined> = {
    qa: process.env.LLM_PROVIDER_QA,
    wiki: process.env.LLM_PROVIDER_WIKI,
    milestone: process.env.LLM_PROVIDER_MILESTONE,
    insight: process.env.LLM_PROVIDER_INSIGHT,
  };
  // milestone 기본은 ollama(로컬 무료 배치, 스펙 §4.3) — qa/wiki 기본은 기존대로 claude
  const fallback: Record<LlmTask, "claude" | "ollama"> = { qa: "claude", wiki: "claude", milestone: "ollama", insight: "ollama" };
  // 빈 문자열(env 선언만 하고 값 없음)은 미설정으로 취급
  const name = (envKey[task] || undefined) ?? fallback[task];
  if (name === "ollama") return ollamaProvider();
  if (name === "claude") return claudeProvider();
  throw new Error(`알 수 없는 LLM 프로바이더: ${name} (claude | ollama)`);
}

export type { CompleteRequest, CompleteResult, LlmProvider } from "./types";
