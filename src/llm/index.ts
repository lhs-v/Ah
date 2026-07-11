import { claudeProvider } from "./claude";
import { ollamaProvider } from "./ollama";
import type { LlmProvider } from "./types";

export type LlmTask = "qa" | "wiki" | "milestone";

export function getProvider(task: LlmTask): LlmProvider {
  // env를 호출 시점에 읽어야 vi.stubEnv 테스트가 정상 동작한다
  const envKey =
    task === "qa"
      ? process.env.LLM_PROVIDER_QA
      : task === "wiki"
        ? process.env.LLM_PROVIDER_WIKI
        : process.env.LLM_PROVIDER_MILESTONE;
  // milestone 기본은 ollama(로컬 무료 배치, 스펙 §4.3) — qa/wiki 기본은 기존대로 claude
  const name = envKey ?? (task === "milestone" ? "ollama" : "claude");
  if (name === "ollama") return ollamaProvider();
  if (name === "claude") return claudeProvider();
  throw new Error(`알 수 없는 LLM 프로바이더: ${name} (claude | ollama)`);
}

export type { CompleteRequest, CompleteResult, LlmProvider } from "./types";
