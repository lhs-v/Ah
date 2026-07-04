import type { LlmProvider } from "./types";

export function ollamaProvider(model?: string): LlmProvider {
  const resolvedModel = model ?? process.env.OLLAMA_MODEL ?? "qwen3.5:9b";
  const base = process.env.OLLAMA_BASE_URL ?? "http://localhost:11434";
  return async ({ system, prompt, maxTokens }) => {
    const res = await fetch(`${base}/api/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: resolvedModel,
        system,
        prompt,
        stream: false,
        think: false,
        options: maxTokens ? { num_predict: maxTokens } : undefined,
      }),
    });
    if (!res.ok) throw new Error(`ollama ${res.status}: ${await res.text()}`);
    const json = await res.json();
    return { text: json.response, provider: "ollama", model: resolvedModel };
  };
}
