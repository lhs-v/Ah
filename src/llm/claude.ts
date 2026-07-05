import type { LlmProvider } from "./types";

export function claudeProvider(model?: string): LlmProvider {
  const resolvedModel = model ?? process.env.CLAUDE_MODEL ?? "claude-sonnet-4-6";
  return async ({ system, prompt, maxTokens, format }) => {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY가 설정되지 않았습니다 (또는 LLM_PROVIDER_QA=ollama로 전환)");
    const jsonInstruction = format
      ? `\n\n반드시 다음 JSON 스키마에 맞는 JSON만 출력하라(설명·마크다운 금지):\n${JSON.stringify(format)}`
      : "";
    const finalSystem = system != null || format != null ? `${system ?? ""}${jsonInstruction}` : undefined;
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: resolvedModel,
        max_tokens: maxTokens ?? 1024,
        system: finalSystem,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!res.ok) throw new Error(`claude ${res.status}: ${await res.text()}`);
    const json = await res.json();
    const text = (json.content ?? [])
      .filter((b: any) => b.type === "text")
      .map((b: any) => b.text)
      .join("");
    return { text, provider: "claude", model: resolvedModel };
  };
}
