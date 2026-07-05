import { describe, it, expect } from "vitest";
import { wikiLinksToMarkdown } from "@/wiki/render";

describe("wikiLinksToMarkdown", () => {
  it("[[제목]]을 /wiki/slug 마크다운 링크로 바꾼다", () => {
    expect(wikiLinksToMarkdown("[[Multi-Head Attention]] 참고")).toBe(
      "[Multi-Head Attention](/wiki/multi-head-attention) 참고",
    );
  });
  it("링크 없는 본문은 그대로", () => {
    expect(wikiLinksToMarkdown("plain")).toBe("plain");
  });
});
