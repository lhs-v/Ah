import { describe, it, expect, vi, afterEach } from "vitest";
import { embed, cosineSimilarity } from "@/embeddings/model";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("embed", () => {
  it("ollama /api/embeddings를 호출하고 벡터를 반환한다", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ embedding: [0.1, 0.2, 0.3] })));
    vi.stubGlobal("fetch", fetchMock);
    const vec = await embed("transformer attention");
    expect(vec).toEqual([0.1, 0.2, 0.3]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [unknown, RequestInit];
    expect(String(url)).toContain("/api/embeddings");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ model: "mxbai-embed-large", prompt: "transformer attention" });
  });

  it("OLLAMA_EMBED_MODEL 환경변수로 모델을 바꾼다", async () => {
    vi.stubEnv("OLLAMA_EMBED_MODEL", "nomic-embed-text");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ embedding: [1] })));
    vi.stubGlobal("fetch", fetchMock);
    await embed("x");
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [unknown, RequestInit])[1].body as string);
    expect(body.model).toBe("nomic-embed-text");
  });

  it("빈 임베딩이면 throw", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ embedding: [] }))));
    await expect(embed("x")).rejects.toThrow(/빈 임베딩/);
  });

  it("비정상 응답이면 throw", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 500 })));
    await expect(embed("x")).rejects.toThrow(/ollama embed 500/);
  });
});

describe("cosineSimilarity", () => {
  it("동일 벡터는 1", () => {
    expect(cosineSimilarity([1, 2, 3], [1, 2, 3])).toBeCloseTo(1, 6);
  });

  it("직교 벡터는 0", () => {
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 6);
  });

  it("반대 벡터는 -1", () => {
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1, 6);
  });

  it("영벡터는 0을 반환한다 (0 나눗셈 방지)", () => {
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
  });
});
