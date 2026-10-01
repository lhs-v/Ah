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
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ embeddings: [[1]] })));
    vi.stubGlobal("fetch", fetchMock);
    await embed("x");
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [unknown, RequestInit])[1].body as string);
    expect(body.model).toBe(embedModelName());
  });
});

/**
 * Ollama 0.35부터 옛 주소 `/api/embeddings {prompt}`는 모델 한도(mxbai 512토큰)를 넘는 입력에 500을 낸다
 * (전에는 앞에서 조용히 잘랐다 — 09-27부터 큐레이션 회차가 매번 실패한 원인). 새 주소 `/api/embed`에
 * `truncate: true`를 실어야 종전과 같은 "앞 512토큰" 동작이 된다. 응답 형상도 다르다(`embeddings: number[][]`).
 */
describe("embed", () => {
  it("ollama /api/embed를 {model, input, truncate:true}로 호출하고 embeddings[0]을 반환한다", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      model: "mxbai-embed-large", embeddings: [[0.1, 0.2, 0.3]], prompt_eval_count: 4,
    })));
    vi.stubGlobal("fetch", fetchMock);
    const vec = await embed("transformer attention");
    expect(vec).toEqual([0.1, 0.2, 0.3]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [unknown, RequestInit];
    expect(String(url)).toBe("http://localhost:11434/api/embed");
    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body as string);
    expect(body).toEqual({ model: "mxbai-embed-large", input: "transformer attention", truncate: true });
  });

  it("OLLAMA_BASE_URL을 따른다", async () => {
    vi.stubEnv("OLLAMA_BASE_URL", "http://ollama.local:9999");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ embeddings: [[1]] })));
    vi.stubGlobal("fetch", fetchMock);
    await embed("x");
    expect(String((fetchMock.mock.calls[0] as unknown as [unknown])[0])).toBe("http://ollama.local:9999/api/embed");
  });

  it("긴 입력(논문 초록·본문 8,000자)도 자르지 않고 그대로 보낸다 — 절단은 서버의 truncate가 한다", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ embeddings: [[1, 2]], prompt_eval_count: 512 })));
    vi.stubGlobal("fetch", fetchMock);
    const long = "attention ".repeat(800); // 8,000자 — mxbai 512토큰을 훌쩍 넘는다
    expect(await embed(long)).toEqual([1, 2]);
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [unknown, RequestInit])[1].body as string);
    expect(body.input).toBe(long);
    expect(body.truncate).toBe(true);
  });

  it("OLLAMA_EMBED_MODEL 환경변수로 모델을 바꾼다", async () => {
    vi.stubEnv("OLLAMA_EMBED_MODEL", "nomic-embed-text");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ embeddings: [[1]] })));
    vi.stubGlobal("fetch", fetchMock);
    await embed("x");
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [unknown, RequestInit])[1].body as string);
    expect(body.model).toBe("nomic-embed-text");
  });

  it("빈 임베딩이면 throw — embeddings가 비었거나 첫 벡터가 비었거나 칸이 없을 때", async () => {
    for (const json of [{ embeddings: [] }, { embeddings: [[]] }, {}, { embedding: [1, 2] }]) {
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(json))));
      await expect(embed("x"), JSON.stringify(json)).rejects.toThrow(/빈 임베딩/);
    }
  });

  it("비정상 응답이면 상태와 본문을 실어 throw(형식 `ollama embed <status>: <body>` — 로그 grep 계약)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ error: "the input length exceeds the context length" }), { status: 500 },
    )));
    await expect(embed("x")).rejects.toThrow('ollama embed 500: {"error":"the input length exceeds the context length"}');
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
