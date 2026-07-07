import { describe, it, expect } from "vitest";
import { nodeAlias } from "@/graph/node-alias";

describe("nodeAlias", () => {
  it("괄호 별칭을 우선 추출한다", () => {
    expect(nodeAlias("Language Models are Few-Shot Learners (GPT-3)")).toBe("GPT-3");
    expect(nodeAlias("Deep Contextualized Word Representations (ELMo)")).toBe("ELMo");
  });

  it("괄호가 없으면 콜론 앞부분을 쓴다", () => {
    expect(nodeAlias("BERT: Pre-training of Deep Bidirectional Transformers")).toBe("BERT");
    expect(nodeAlias("Adam: A Method for Stochastic Optimization")).toBe("Adam");
  });

  it("괄호·콜론이 없으면 제목을 22자 이내로 축약한다", () => {
    expect(nodeAlias("Attention Is All You Need")).toBe("Attention Is All You Need");
    const long = nodeAlias("Deep Residual Learning for Image Recognition");
    expect(long.length).toBeLessThanOrEqual(23); // 22자 + …
    expect(long.endsWith("…")).toBe(true);
    expect(long.startsWith("Deep Residual")).toBe(true);
  });

  it("빈/미상 제목은 (미상)", () => {
    expect(nodeAlias("")).toBe("(미상)");
    expect(nodeAlias("(제목 미상)")).toBe("(미상)");
  });

  it("괄호 안이 너무 길면(설명형) 별칭으로 쓰지 않고 축약으로 폴백한다", () => {
    // 13자 이상 괄호는 별칭이 아니라 부연설명 → 콜론/축약 규칙으로 폴백
    expect(nodeAlias("Some Title (a long parenthetical explanation here)")).toBe("Some Title (a long…");
  });
});
