import { describe, it, expect } from "vitest";
import { detectCitation, type CorpusPaperKey } from "@/citations/detect";
import { normalizeFingerprint } from "@/citations/structure";

const transformer: CorpusPaperKey = {
  id: "T", title: "Attention Is All You Need", arxivId: "1706.03762",
  firstAuthorSurname: "Vaswani", year: 2017,
};
const nerf: CorpusPaperKey = { id: "N", title: "NeRF", arxivId: "2003.08934", firstAuthorSurname: "Mildenhall", year: 2020 };

describe("detectCitation — 결정론 3층 키", () => {
  it("1층: 항목 내 arXiv ID면 certain (스타일 무관)", () => {
    const refs = "J. Doe. Some survey. arXiv preprint arXiv:1706.03762, 2017.";
    expect(detectCitation(transformer, refs)).toMatchObject({ hit: true, key: "arxiv", certainty: "certain" });
  });
  it("2층: 정규화 제목 지문 부분열이면 certain (줄바꿈 하이픈 관용)", () => {
    const refs = "A. Vaswani et al. Attention is all\nyou need. In NeurIPS, 2017.";
    expect(detectCitation(transformer, refs)).toMatchObject({ hit: true, key: "title", certainty: "certain" });
  });
  it("3층: 지문이 깨져도 성+연도 동반이면 probable", () => {
    const refs = "Vaswani, A., et al. Attentlon is a1l you need (OCR 오염). 2017."; // 지문 불일치 유도
    const r = detectCitation(transformer, refs);
    expect(r).toMatchObject({ hit: true, key: "fuzzy", certainty: "probable" });
  });
  it("짧은 제목은 지문 단독 통과 금지 — 성+연도 없으면 미탐", () => {
    const refs = "Nerf guns are fun toys. 1999."; // 'nerf' 부분열이지만 무관
    expect(detectCitation(nerf, refs).hit).toBe(false);
  });
  it("아무 키도 없으면 미탐", () => {
    expect(detectCitation(transformer, "Unrelated entry. 2010.").hit).toBe(false);
  });
  it("arXiv ID 없는 논문도 긴 제목 지문 단독으로 certain (2층 주경로 — S2 공백 10편의 존재 이유)", () => {
    const p = { ...transformer, arxivId: null };
    expect(detectCitation(p, "X. Attention is all you need. NeurIPS 2017.")).toMatchObject({ hit: true, key: "title", certainty: "certain" });
  });
  it("짧은 제목 + 연도만(성 없음)이면 미탐 — SHORT_FP 가드는 성·연도 AND", () => {
    expect(detectCitation(nerf, "nerf rendering. 2020.").hit).toBe(false); // 성 Mildenhall 없음
  });
  it("refsFp 선계산 주입해도 결과 동일 (2층 재사용)", () => {
    const refs = "A. Vaswani et al. Attention is all\nyou need. In NeurIPS, 2017.";
    const precomputed = normalizeFingerprint(refs);
    expect(detectCitation(transformer, refs, precomputed)).toMatchObject({ hit: true, key: "title", certainty: "certain" });
  });
});
