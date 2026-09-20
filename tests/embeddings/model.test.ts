import { describe, it, expect, vi, afterEach } from "vitest";
import { embed, cosineSimilarity, embedModelName } from "@/embeddings/model";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/**
 * 모델 이름의 단일 원천(수정 라운드 1 M2). 이 이름은 실 호출의 `model` 필드이면서 동시에
 * method_embeddings.model 컬럼과 그 행을 골라 읽는 쿼리의 기준이라, 사본이 하나라도 남으면
 * "저장은 되는데 아무도 못 읽는" 행이 생긴다 — 그래서 embed가 보내는 값과 같은지까지 맞댄다.
 */
describe("embedModelName", () => {
  it("기본값은 mxbai-embed-large · env가 있으면 그것(순수 — fetch를 안 쓴다)", () => {
    expect(embedModelName()).toBe("mxbai-embed-large");
    vi.stubEnv("OLLAMA_EMBED_MODEL", "nomic-embed-text");
    expect(embedModelName()).toBe("nomic-embed-text");
  });

  it("embed가 실제로 보내는 model이 embedModelName()과 같다(사본 금지)", async () => {
    vi.stubEnv("OLLAMA_EMBED_MODEL", "some-other-model");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ embedding: [1] })));
    vi.stubGlobal("fetch", fetchMock);
    await embed("x");
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [unknown, RequestInit])[1].body as string);
    expect(body.model).toBe(embedModelName());
  });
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
