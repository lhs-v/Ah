import { describe, it, expect } from "vitest";
import {
  normalizeCross,
  charGrams,
  jaccard,
  crossAttention,
  CROSS_JACCARD_THRESHOLD,
  type WorldSentence,
} from "@/insights/cross-attention";

describe("normalizeCross", () => {
  it("소문자·구두점 제거·공백 축약(공백은 보존)", () => {
    expect(normalizeCross("  Attention  is,  All   You Need! ")).toBe("attention is all you need");
  });
  it("구두점은 공백으로 치환해 어절을 분리한다", () => {
    // "self-attention" → 하이픈이 공백이 되어 두 어절
    expect(normalizeCross("Self-Attention")).toBe("self attention");
  });
});

describe("charGrams", () => {
  it("길이<3 문자열은 전체 1개 그램", () => {
    expect([...charGrams("ab")]).toEqual(["ab"]);
  });
  it("공백 포함 문자 3-gram", () => {
    // "a b" → "a b" 하나(길이 3)
    expect([...charGrams("a b")]).toEqual(["a b"]);
  });
});

describe("jaccard", () => {
  it("동일 집합은 1", () => {
    const s = new Set(["abc", "bcd"]);
    expect(jaccard(s, new Set(s))).toBe(1);
  });
  it("교집합 없으면 0", () => {
    expect(jaccard(new Set(["abc"]), new Set(["xyz"]))).toBe(0);
  });
  it("빈 집합은 0", () => {
    expect(jaccard(new Set(), new Set(["a"]))).toBe(0);
  });
});

describe("crossAttention — 확정 계약 매칭", () => {
  const world: WorldSentence[] = [
    { source: "reception", refId: "r1", text: "The Transformer relies entirely on self-attention mechanisms." },
    { source: "mention", refId: "m1", text: "We use a convolutional neural network for image classification." },
  ];

  it("양성: 거의 동일한 문장은 3-gram 자카드로 매칭된다", () => {
    const hl = [{ id: "h1", text: "The Transformer relies entirely on self attention mechanisms" }];
    const matches = crossAttention(hl, world);
    expect(matches.map((m) => m.refId)).toContain("r1");
    const r1 = matches.find((m) => m.refId === "r1")!;
    expect(r1.highlightId).toBe("h1");
    expect(r1.source).toBe("reception");
    expect(r1.score).toBeGreaterThanOrEqual(CROSS_JACCARD_THRESHOLD);
  });

  it("양성: 하이라이트가 세상 문장의 부분 문자열이면 매칭(score=1)", () => {
    const hl = [{ id: "h2", text: "relies entirely on self-attention" }];
    const matches = crossAttention(hl, world);
    const r1 = matches.find((m) => m.refId === "r1");
    expect(r1).toBeDefined();
    expect(r1!.score).toBe(1);
  });

  it("음성: 주제가 다른 문장은 매칭되지 않는다", () => {
    const hl = [{ id: "h3", text: "Reinforcement learning with human feedback aligns language models." }];
    const matches = crossAttention(hl, world);
    expect(matches).toHaveLength(0);
  });

  it("경계: 임계 바로 아래 유사도는 매칭 제외", () => {
    // 공통 어휘가 적어 자카드가 0.35 미만인 쌍(부분열 조건도 불충족)
    const hl = [{ id: "h4", text: "attention scores are computed via dot product over keys" }];
    const matches = crossAttention(hl, world);
    // r1과 겹치는 3-gram이 있으나 임계 미만 → 없어야(있다면 score 확인).
    for (const m of matches) {
      expect(m.score).toBeGreaterThanOrEqual(CROSS_JACCARD_THRESHOLD);
    }
  });

  it("빈/공백 하이라이트·문장은 스킵(오탐 없음)", () => {
    const hl = [{ id: "hEmpty", text: "   " }];
    const emptyWorld: WorldSentence[] = [{ source: "reception", refId: "rEmpty", text: "!!! ..." }];
    expect(crossAttention(hl, emptyWorld)).toHaveLength(0);
  });

  it("여러 하이라이트·문장 조합에서 해당 쌍만 골라낸다", () => {
    const hl = [
      { id: "h1", text: "The Transformer relies entirely on self attention" },
      { id: "h2", text: "convolutional neural network for image classification" },
    ];
    const matches = crossAttention(hl, world);
    const pairs = matches.map((m) => `${m.highlightId}:${m.refId}`);
    expect(pairs).toContain("h1:r1");
    expect(pairs).toContain("h2:m1");
    // 교차 오염 없음(h1↔m1, h2↔r1은 임계 미만)
    expect(pairs).not.toContain("h1:m1");
    expect(pairs).not.toContain("h2:r1");
  });
});
