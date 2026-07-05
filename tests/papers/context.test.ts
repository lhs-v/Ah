import { describe, it, expect } from "vitest";
import { buildPaperContext, MAX_CONTEXT_CHARS } from "@/papers/context";

describe("buildPaperContext", () => {
  it("pages가 있으면 [p.N] 표식으로 조립한다", () => {
    expect(buildPaperContext({ pages: ["one", "two"], fullText: "x" })).toBe("[p.1]\none\n\n[p.2]\ntwo");
  });

  it("pages가 전부 공백이면 fullText로 폴백한다", () => {
    expect(buildPaperContext({ pages: ["", " "], fullText: "legacy" })).toBe("legacy");
  });

  it("상한을 넘으면 자르고 표식을 남긴다", () => {
    const out = buildPaperContext({ pages: null, fullText: "a".repeat(MAX_CONTEXT_CHARS + 100) });
    expect(out.length).toBeLessThan(MAX_CONTEXT_CHARS + 50);
    expect(out).toContain("[... 이하 생략 ...]");
  });

  it("maxChars 인자로 예산을 줄일 수 있다 (위키 프롬프트 예산 배분용)", () => {
    const out = buildPaperContext({ pages: null, fullText: "a".repeat(30_000) }, 10_000);
    expect(out.length).toBeLessThan(10_050);
    expect(out).toContain("[... 이하 생략 ...]");
  });
});
