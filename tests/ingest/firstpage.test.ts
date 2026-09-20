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

  // 폴백 사슬(2026-09-20) 이후 이 추정 제목은 pdf_only 논문의 **저장되는 제목**이다 — 세로
  // 스탬프가 첫 줄로 올라온 PDF에서 "arXiv:… [cs.CL] 19 Dec 2023"이 영구 제목이 되던 자리.
  it("arXiv 스탬프 줄은 건너뛴다(제목이 아니다)", () => {
    const text = "arXiv:2312.11805v1  [cs.CL]  19 Dec 2023\nGemini: A Family of Highly Capable Multimodal Models\nGemini Team, Google";
    expect(guessTitle(text)).toBe("Gemini: A Family of Highly Capable Multimodal Models");
    // 짧은 제목의 둘째 줄 이어붙이기도 스탬프를 건너뛴 **다음** 줄들로 센다.
    const short = "arXiv:2307.09288v2 [cs.CL] 19 Jul 2023\nLlama 2: Open Foundation\nand Fine-Tuned Chat Models";
    expect(guessTitle(short)).toBe("Llama 2: Open Foundation and Fine-Tuned Chat Models");
  });

  it("빈 텍스트면 null", () => {
    expect(guessTitle("   \n  ")).toBeNull();
    expect(guessTitle("arXiv:2312.11805v1 [cs.CL] 19 Dec 2023")).toBeNull(); // 스탬프뿐이면 제목 없음
  });
});
