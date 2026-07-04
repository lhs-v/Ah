export type CompleteRequest = { system?: string; prompt: string; maxTokens?: number };
export type CompleteResult = { text: string; provider: string; model: string };
export type LlmProvider = (req: CompleteRequest) => Promise<CompleteResult>;
