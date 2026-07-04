import { describe, it, expect } from "vitest";
import { findArxivId, guessTitle } from "@/ingest/firstpage";

describe("findArxivId", () => {
  it("본문 어딘가의 arXiv:2307.09288 패턴을 찾는다", () => {
    const text = "Llama 2: Open Foundation...\n\narXiv:2307.09288v2 [cs.CL] 19 Jul 2023";
    expect(findArxivId(text)).toBe("2307.09288");
  });

  it("없으면 null", () => {
    expect(findArxivId("no id here")).toBeNull();
  });
});

describe("guessTitle", () => {
  it("첫 비어있지 않은 줄을 제목으로 삼는다", () => {
    const text = "\nAttention Is All You Need\nAshish Vaswani, Noam Shazeer\nGoogle Brain";
    expect(guessTitle(text)).toBe("Attention Is All You Need");
  });

  it("첫 줄이 짧으면(25자 미만) 둘째 줄을 이어붙인다 — 두 줄 제목 대응", () => {
    const text = "Llama 2: Open Foundation\nand Fine-Tuned Chat Models\nHugo Touvron et al.";
    expect(guessTitle(text)).toBe("Llama 2: Open Foundation and Fine-Tuned Chat Models");
  });

  it("빈 텍스트면 null", () => {
    expect(guessTitle("   \n  ")).toBeNull();
  });
});
