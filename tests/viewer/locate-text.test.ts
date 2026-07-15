import { describe, it, expect } from "vitest";
import { locateSentence, normalizeWithMap, type LocateMap } from "@/viewer/locate-text";

describe("normalizeWithMap", () => {
  it("구두점을 공백으로 축약하고 원문 오프셋 매핑을 유지한다", () => {
    const { norm, map } = normalizeWithMap("self-attention  is");
    expect(norm).toBe("self attention is");
    // norm[0]='s' → 원문 index 0
    expect(map[0]).toBe(0);
    // norm의 'a'(attention 시작)는 원문 "self-attention"의 'a' 위치(index 5)
    expect(map[norm.indexOf("attention")]).toBe(5);
  });
  it("말미 공백·구두점은 잘라낸다", () => {
    const { norm } = normalizeWithMap("done.  ");
    expect(norm).toBe("done");
  });
});

describe("locateSentence", () => {
  const page: LocateMap = {
    page: 3,
    // 본문 원문(소문자 textmap.lower 모사): 대상 구절이 중간에 있다.
    lower:
      "in this section we show that the transformer relies entirely on self-attention mechanisms, dispensing with recurrence.",
  };

  it("세상 문장의 특이 구절이 본문에 있으면 그 범위를 찾는다", () => {
    // 세상 문장(인용 논문 어투)이지만 공통 구절을 공유한다.
    const sentence = "Prior work shows the Transformer relies entirely on self-attention mechanisms for sequence modeling.";
    const hit = locateSentence(sentence, [page]);
    expect(hit).not.toBeNull();
    expect(hit!.page).toBe(3);
    // 찾은 범위가 원문에서 앵커 구절을 덮는다.
    const slice = page.lower.slice(hit!.start, hit!.end);
    expect(slice).toContain("transformer relies entirely on self");
  });

  it("공통 구절이 없으면 null(조용히 생략 계약)", () => {
    const sentence = "We propose a novel diffusion sampler for protein structure generation.";
    expect(locateSentence(sentence, [page])).toBeNull();
  });

  it("너무 짧은 문장은 국소화하지 않는다(오탐 방지)", () => {
    expect(locateSentence("we show", [page])).toBeNull();
  });

  it("여러 페이지 중 매치되는 페이지를 반환한다", () => {
    const pages: LocateMap[] = [
      { page: 1, lower: "abstract. we introduce a new benchmark for evaluation." },
      page,
    ];
    const sentence = "The Transformer relies entirely on self-attention mechanisms as the authors note.";
    const hit = locateSentence(sentence, pages);
    expect(hit?.page).toBe(3);
  });
});
