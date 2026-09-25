// E-1 Task 1: 유사 어휘 후보 순수 함수 — 승인 시점 파편화 판단 재료(dedup이 일부러 놓치는 "의미 유사"를
// 사람이 보고 판단하게). 리뷰 실사례(atrous-convolution vs dilated-convolution)를 픽스처로.
import { describe, it, expect } from "vitest";
import { topSimilarConcept } from "@/notes/similar-concepts";

const existing = [
  { slug: "dilated-convolution", name: "Dilated Convolution", aliases: [] as string[] },
  { slug: "depthwise-convolution", name: "Depthwise Convolution", aliases: [] },
  { slug: "multi-latent-attention-mla", name: "Multi-latent Attention (MLA)", aliases: [] },
  { slug: "feedforward-network", name: "Feedforward Network", aliases: [] },
];

describe("similar-concepts", () => {
  it("토큰이 겹치는 기존 개념을 1위로 제시한다(동점은 existing 순서 — 안정 정렬)", () => {
    // 'convolution' 공유 → dilated·depthwise 동점 1/3, 배열 순서상 dilated가 앞
    expect(topSimilarConcept("atrous-convolution", existing)).toEqual({ slug: "dilated-convolution", name: "Dilated Convolution", score: 1 / 3 });
  });
  it("자기 자신과 동일 slug는 제외", () => {
    expect(topSimilarConcept("dilated-convolution", existing)?.slug).toBe("depthwise-convolution");
  });
  it("topSimilarConcept: 1위를 점수와 함께 준다(자동 fold 판정 재료 — 개념 층 §2.1 ②)", () => {
    const top = topSimilarConcept("dilated-convolution-dilation", existing);
    expect(top).toEqual({ slug: "dilated-convolution", name: "Dilated Convolution", score: 2 / 3 });
  });
  it("topSimilarConcept: 겹치는 토큰이 없으면 null(잡음 방지)", () => {
    expect(topSimilarConcept("quantum-annealing", existing)).toBeNull();
  });
});
