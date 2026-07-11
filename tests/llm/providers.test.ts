import { describe, it, expect, vi, afterEach } from "vitest";
import { ollamaProvider } from "@/llm/ollama";
import { claudeProvider } from "@/llm/claude";
import { getProvider } from "@/llm";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("ollamaProvider", () => {
  it("generate API를 think=false, stream=false로 호출하고 응답을 매핑한다", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ response: "답변" })));
    vi.stubGlobal("fetch", fetchMock);
    const result = await ollamaProvider("test-model")({ prompt: "질문", maxTokens: 100 });
    expect(result).toEqual({ text: "답변", provider: "ollama", model: "test-model" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [unknown, RequestInit];
    expect(String(url)).toContain("/api/generate");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ model: "test-model", prompt: "질문", stream: false, think: false });
    // num_ctx: Ollama 기본값(4096)이 긴 논문 프롬프트를 잘라내는 것을 막는 필수 옵션
    expect(body.options).toEqual({ num_ctx: 32768, num_predict: 100 });
  });

  it("비정상 응답이면 throw", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 500 })));
    await expect(ollamaProvider("m")({ prompt: "q" })).rejects.toThrow(/ollama 500/);
  });
});

describe("claudeProvider", () => {
  it("Messages API를 호출하고 text 블록을 이어붙인다", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ content: [{ type: "text", text: "안" }, { type: "text", text: "녕" }] })),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await claudeProvider("claude-test")({ prompt: "q", system: "s" });
    expect(result.text).toBe("안녕");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [unknown, RequestInit];
    expect(String(url)).toBe("https://api.anthropic.com/v1/messages");
    const headers = init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("sk-test");
    const body = JSON.parse(init.body as string);
    expect(body.system).toBe("s");
    expect(body.messages).toEqual([{ role: "user", content: "q" }]);
  });

  it("API 키가 없으면 throw", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    await expect(claudeProvider("m")({ prompt: "q" })).rejects.toThrow(/ANTHROPIC_API_KEY/);
  });
});

describe("format (구조화 출력)", () => {
  it("ollama는 format 필드를 그대로 전달한다", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ response: "{}" })));
    vi.stubGlobal("fetch", fetchMock);
    const schema = { type: "object", properties: { a: { type: "string" } } };
    await ollamaProvider("m")({ prompt: "q", format: schema });
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [unknown, RequestInit])[1].body as string);
    expect(body.format).toEqual(schema);
  });

  it("claude는 format이 있으면 JSON 강제 지시를 system에 덧붙인다", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ content: [{ type: "text", text: "{}" }] })));
    vi.stubGlobal("fetch", fetchMock);
    await claudeProvider("m")({ prompt: "q", system: "기본", format: { type: "object" } });
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [unknown, RequestInit])[1].body as string);
    expect(body.system).toContain("기본");
    expect(body.system).toContain("JSON");
  });

  it("claude format-only(시스템 없이) 호출 시 body.system이 JSON 지시를 포함한다", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ content: [{ type: "text", text: "{}" }] })));
    vi.stubGlobal("fetch", fetchMock);
    await claudeProvider("m")({ prompt: "q", format: { type: "object" } });
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [unknown, RequestInit])[1].body as string);
    expect(body.system).toContain("JSON");
    expect(body.system).not.toContain("undefined");
  });
});

describe("getProvider", () => {
  it("LLM_PROVIDER_QA=ollama면 ollama 프로바이더를 쓴다", async () => {
    vi.stubEnv("LLM_PROVIDER_QA", "ollama");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ response: "ok" })));
    vi.stubGlobal("fetch", fetchMock);
    const result = await getProvider("qa")({ prompt: "q" });
    expect(result.provider).toBe("ollama");
  });

  it("알 수 없는 프로바이더면 throw", () => {
    vi.stubEnv("LLM_PROVIDER_QA", "gpt");
    expect(() => getProvider("qa")).toThrow(/알 수 없는/);
  });

  it("env 미설정 시 milestone은 ollama가 기본", async () => {
    // LLM_PROVIDER_MILESTONE을 명시적으로 제거해 fallback 경로를 검증한다
    vi.stubEnv("LLM_PROVIDER_MILESTONE", "");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ response: "ok" })));
    vi.stubGlobal("fetch", fetchMock);
    const result = await getProvider("milestone")({ prompt: "q" });
    expect(result.provider).toBe("ollama");
  });

  it("LLM_PROVIDER_MILESTONE=claude면 claude 프로바이더를 쓴다", async () => {
    vi.stubEnv("LLM_PROVIDER_MILESTONE", "claude");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }] })),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await getProvider("milestone")({ prompt: "q" });
    expect(result.provider).toBe("claude");
  });
});
