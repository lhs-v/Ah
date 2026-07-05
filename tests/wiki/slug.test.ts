import { describe, it, expect } from "vitest";
import { slugify, parseWikiLinks } from "@/wiki/slug";

describe("slugify", () => {
  it("소문자·대시로 정규화한다", () => {
    expect(slugify("Multi-Head Attention")).toBe("multi-head-attention");
    expect(slugify("  RLHF  ")).toBe("rlhf");
  });
  it("한국어를 보존한다", () => {
    expect(slugify("어텐션 메커니즘")).toBe("어텐션-메커니즘");
  });
  it("특수문자를 제거하고 대시를 접는다", () => {
    expect(slugify("GPT-3: Few/Shot!!")).toBe("gpt-3-few-shot");
  });
});

describe("parseWikiLinks", () => {
  it("[[링크]]를 slug 집합으로 뽑는다", () => {
    const md = "이 논문은 [[Transformer]]와 [[Multi-Head Attention]]을 쓴다. [[Transformer]] 재언급.";
    expect(parseWikiLinks(md)).toEqual(["transformer", "multi-head-attention"]);
  });
  it("링크가 없으면 빈 배열", () => {
    expect(parseWikiLinks("no links")).toEqual([]);
  });
});
