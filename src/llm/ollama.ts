import type { LlmProvider } from "./types";

// Ollama 기본 num_ctx(4096)로는 논문 전체 프롬프트(~17K 토큰)가 앞에서부터 잘려
// 모델이 참고문헌/부록만 보게 된다 — 프롬프트 상한(60K자)을 여유 있게 덮는 값으로 고정
const NUM_CTX = 32768;

/** Ollama 데몬 기본 URL(운영 노브). */
export function ollamaBaseUrl(): string {
  return process.env.OLLAMA_URL ?? process.env.OLLAMA_BASE_URL ?? "http://localhost:11434";
}

/** Ollama 가동 여부 프로브 — /api/tags 200이면 true. 운영 루틴(Area 이름 다듬기 — 구 needsLlm 판정은 2026-09-24 은퇴)이
 *  미가동 시 에러 대신 조용히 skip하도록 선판정. 짧은 타임아웃(기본 2s)으로 블로킹 방지. */
export async function ollamaAvailable(timeoutMs = 2000): Promise<boolean> {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    const res = await fetch(`${ollamaBaseUrl()}/api/tags`, { signal: ctl.signal });
    clearTimeout(t);
    return res.ok;
  } catch {
    return false;
  }
}

export function ollamaProvider(model?: string): LlmProvider {
  const resolvedModel = model ?? process.env.OLLAMA_MODEL ?? "qwen3.5:9b";
  const base = ollamaBaseUrl();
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
