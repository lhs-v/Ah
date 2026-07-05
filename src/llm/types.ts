export type CompleteRequest = {
  system?: string;
  prompt: string;
  maxTokens?: number;
  /** JSON 스키마 — ollama는 format 필드로, claude는 system 지시로 강제 */
  format?: Record<string, unknown>;
};
export type CompleteResult = { text: string; provider: string; model: string };
export type LlmProvider = (req: CompleteRequest) => Promise<CompleteResult>;
