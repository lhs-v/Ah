import { describe, it, expect } from "vitest";
import { verifyAnchors, normalizeForMatch } from "@/notes/verify-anchors";

const pages = ["We study scaling laws for language models.", "Results:  attention   is all you need."];

describe("verifyAnchors", () => {
  it("공백 차이를 무시하고 원문 실존 인용을 페이지와 함께 verified 처리한다", () => {
    const out = verifyAnchors([{ quote: "attention is all\nyou need", page: null, verified: false }], pages, null);
    expect(out[0]).toMatchObject({ quote: "attention is all\nyou need", page: 2, verified: true });
  });
  it("verified 앵커는 yRatio(페이지 내 위치 근사, H-1b)를 갖는다 — 페이지 앞쪽이면 작다", () => {
    // "results: attention is all you need." 에서 "attention"은 문자열 앞쪽(~0.15) — 상단 근사
    const out = verifyAnchors([{ quote: "attention is all you need", page: null, verified: false }], pages, null);
    expect(out[0].yRatio).toBeGreaterThan(0);
    expect(out[0].yRatio).toBeLessThan(0.5);
  });
  it("원문에 없는 인용은 verified:false 유지(버리지 않는다 — §4 미배치 정직 표기)", () => {
    const out = verifyAnchors([{ quote: "made up sentence", page: null, verified: false }], pages, null);
    expect(out[0].verified).toBe(false);
    expect(out[0].page).toBeNull();
  });
  it("pages 없이 fullText만 있으면 page는 null, verified만 판단", () => {
    const out = verifyAnchors([{ quote: "scaling laws", page: null, verified: false }], null, "big scaling  laws text");
    expect(out[0]).toEqual({ quote: "scaling laws", page: null, verified: true });
  });
  it("8자 미만 인용은 우연 일치 위험 — 미배치 처리", () => {
    const out = verifyAnchors([{ quote: "the", page: null, verified: false }], pages, null);
    expect(out[0].verified).toBe(false);
  });
  it("normalizeForMatch: 연속 공백·개행을 단일 공백으로, 소문자화", () => {
    expect(normalizeForMatch("A  b\nC")).toBe("a b c");
  });
});
