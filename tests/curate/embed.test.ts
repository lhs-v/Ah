import { describe, it, expect } from "vitest";
import { cosine, embeddingTextFor } from "@/curate/embed";

describe("embeddingTextFor", () => {
  it("정의 절이 있으면 이름 + 정의 절", () => {
    expect(
      embeddingTextFor({ name: "Multi-latent Attention", description: "CWC 한 줄", definition: "KV 캐시를 잠재 벡터로 압축하는 어텐션." }),
    ).toBe("Multi-latent Attention\n\nKV 캐시를 잠재 벡터로 압축하는 어텐션.");
  });

  it("정의 절이 없으면 이름 + CWC description", () => {
    expect(embeddingTextFor({ name: "MLA", description: "CWC 한 줄", definition: null })).toBe("MLA\n\nCWC 한 줄");
  });

  it("본문이 공백뿐이면 없는 것으로 보고 이름만", () => {
    expect(embeddingTextFor({ name: "MLA", description: "   ", definition: "\n" })).toBe("MLA");
  });
});

describe("cosine", () => {
  it("논문 임베딩의 cosineSimilarity를 그대로 쓴다 — 같은 벡터 1·직교 0·반대 -1", () => {
    expect(cosine([1, 2, 3], [1, 2, 3])).toBeCloseTo(1, 6);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0, 6);
    expect(cosine([1, 0], [-1, 0])).toBeCloseTo(-1, 6);
  });

  it("영벡터는 0(0 나누기 없음)", () => {
    expect(cosine([0, 0], [1, 1])).toBe(0);
  });
});
