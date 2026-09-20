// E-1 Task 1: 유사 어휘 후보 순수 함수 — 승인 시점 파편화 판단 재료(dedup이 일부러 놓치는 "의미 유사"를
// 사람이 보고 판단하게). 리뷰 실사례(atrous-convolution vs dilated-convolution)를 픽스처로.
import { describe, it, expect } from "vitest";
import { similarConcepts, topSimilarConcept } from "@/notes/similar-concepts";

const existing = [
  { slug: "dilated-convolution", name: "Dilated Convolution", aliases: [] as string[] },
  { slug: "depthwise-convolution", name: "Depthwise Convolution", aliases: [] },
  { slug: "multi-latent-attention-mla", name: "Multi-latent Attention (MLA)", aliases: [] },
  { slug: "feedforward-network", name: "Feedforward Network", aliases: [] },
];

describe("similar-concepts", () => {
  it("토큰이 겹치는 기존 개념을 유사도 순으로 제시한다", () => {
    const out = similarConcepts("atrous-convolution", existing, 3);
    expect(out[0].slug).toBe("dilated-convolution"); // 'convolution' 공유 → 최상위 후보군
    expect(out.length).toBeLessThanOrEqual(3);
  });
  it("겹치는 토큰이 없으면 빈 배열(잡음 방지)", () => {
    expect(similarConcepts("quantum-annealing", existing, 3)).toEqual([]);
  });
  it("자기 자신과 동일 slug는 제외", () => {
    const out = similarConcepts("dilated-convolution", existing, 3);
    expect(out.some((c) => c.slug === "dilated-convolution")).toBe(false);
  });
  it("topSimilarConcept: 1위를 점수와 함께 준다(자동 fold 판정 재료 — 개념 층 §2.1 ②)", () => {
    const top = topSimilarConcept("dilated-convolution-dilation", existing);
    expect(top).toEqual({ slug: "dilated-convolution", name: "Dilated Convolution", score: 2 / 3 });
  });
  it("topSimilarConcept: 겹치는 토큰이 없으면 null(similarConcepts의 빈 배열과 같은 규칙)", () => {
    expect(topSimilarConcept("quantum-annealing", existing)).toBeNull();
  });
});
