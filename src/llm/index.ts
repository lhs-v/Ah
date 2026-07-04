import { claudeProvider } from "./claude";
import { ollamaProvider } from "./ollama";
import type { LlmProvider } from "./types";

export type LlmTask = "qa" | "wiki";

export function getProvider(task: LlmTask): LlmProvider {
  const envKey = task === "qa" ? process.env.LLM_PROVIDER_QA : process.env.LLM_PROVIDER_WIKI;
  const name = envKey ?? "claude";
  if (name === "ollama") return ollamaProvider();
  if (name === "claude") return claudeProvider();
  throw new Error(`알 수 없는 LLM 프로바이더: ${name} (claude | ollama)`);
}

export type { CompleteRequest, CompleteResult, LlmProvider } from "./types";
