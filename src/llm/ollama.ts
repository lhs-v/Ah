import type { LlmProvider } from "./types";

// Ollama 기본 num_ctx(4096)로는 논문 전체 프롬프트(~17K 토큰)가 앞에서부터 잘려
// 모델이 참고문헌/부록만 보게 된다 — 프롬프트 상한(60K자)을 여유 있게 덮는 값으로 고정
const NUM_CTX = 32768;

export function ollamaProvider(model?: string): LlmProvider {
  const resolvedModel = model ?? process.env.OLLAMA_MODEL ?? "qwen3.5:9b";
  const base = process.env.OLLAMA_BASE_URL ?? "http://localhost:11434";
  return async ({ system, prompt, maxTokens, format }) => {
    const res = await fetch(`${base}/api/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: resolvedModel,
        system,
        prompt,
        stream: false,
        think: false,
        format,
        options: { num_ctx: NUM_CTX, ...(maxTokens ? { num_predict: maxTokens } : {}) },
      }),
    });
    if (!res.ok) throw new Error(`ollama ${res.status}: ${await res.text()}`);
    const json = await res.json();
    return { text: json.response, provider: "ollama", model: resolvedModel };
  };
}
