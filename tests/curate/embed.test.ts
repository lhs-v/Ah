import { describe, it, expect } from "vitest";
import { embeddingTextFor } from "@/curate/embed";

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
