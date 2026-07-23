import { describe, it, expect } from "vitest";
import { verifyAnchors, normalizeForMatch } from "@/notes/verify-anchors";

const pages = ["We study scaling laws for language models.", "Results:  attention   is all you need."];

describe("verifyAnchors", () => {
  it("완전일치는 match=exact·verified·페이지 확보(공백 정규화)", () => {
    const out = verifyAnchors([{ quote: "attention is all\nyou need", page: null, verified: false }], pages, null);
    expect(out[0]).toMatchObject({ page: 2, verified: true, match: "exact" });
  });
  it("exact 앵커는 yRatio(페이지 내 위치 근사, H-1b)를 갖는다 — 페이지 앞쪽이면 작다", () => {
    const out = verifyAnchors([{ quote: "attention is all you need", page: null, verified: false }], pages, null);
    expect(out[0].yRatio).toBeGreaterThan(0);
    expect(out[0].yRatio).toBeLessThan(0.5);
  });
  it("표현만 바뀐 근사 인용은 match=near·verified(3-gram 결정론, H-1c) — 완전 무관은 none", () => {
    const src = ["We propose a novel attention mechanism for language models that scales efficiently."];
    // 표현 변형: 어순·단어 일부 교체하되 핵심 유지
    const near = verifyAnchors([{ quote: "we propose a novel attention mechanism for language model that scale efficiently", page: null, verified: false }], src, null);
    expect(near[0].match).toBe("near");
    expect(near[0].verified).toBe(true);
    expect(near[0].page).toBe(1);
    // 완전 무관: none
    const none = verifyAnchors([{ quote: "the quick brown fox jumps over the lazy dog repeatedly", page: null, verified: false }], src, null);
    expect(none[0].match).toBe("none");
  });
  it("원문에 없는 인용은 match=none·verified:false(버리지 않는다 — §4 미배치)", () => {
    const out = verifyAnchors([{ quote: "made up sentence here", page: null, verified: false }], pages, null);
    expect(out[0].verified).toBe(false);
    expect(out[0].match).toBe("none");
    expect(out[0].page).toBeNull();
  });
  it("pages 없이 fullText만 있으면 page는 null, match=exact", () => {
    const out = verifyAnchors([{ quote: "scaling laws", page: null, verified: false }], null, "big scaling  laws text");
    expect(out[0]).toMatchObject({ page: null, verified: true, match: "exact" });
  });
  it("8자 미만 인용은 우연 일치 위험 — 미배치 처리", () => {
    const out = verifyAnchors([{ quote: "the", page: null, verified: false }], pages, null);
    expect(out[0].verified).toBe(false);
  });
  it("normalizeForMatch: 연속 공백·개행을 단일 공백으로, 소문자화", () => {
    expect(normalizeForMatch("A  b\nC")).toBe("a b c");
  });
});
