import { describe, it, expect } from "vitest";
import { findQuoteOffsets, findNearOffsets, normalizeKey } from "@/app/papers/[id]/anchor-layer";

// textmap.lower는 flat(개행→공백, 오프셋 보존)의 소문자다. 검색은 여기에 대해 이뤄진다.
describe("anchor-layer/findQuoteOffsets", () => {
  it("정확 인용을 오프셋으로 찾는다", () => {
    const flat = "we study scaling laws for neural language models in depth".toLowerCase();
    const offs = findQuoteOffsets(flat, "scaling laws for neural language models");
    expect(offs).not.toBeNull();
    expect(flat.slice(offs!.start, offs!.end)).toBe("scaling laws for neural language models");
  });

  it("연속 공백·줄바꿈 잔재(다중 공백)를 \\s+로 관용한다", () => {
    // flat은 개행을 공백으로 바꾸지만 이중 공백은 남을 수 있다 → \s+ 유연화가 매칭해야 함.
    const flat = "transformer  architecture   with attention".toLowerCase();
    const offs = findQuoteOffsets(flat, "transformer architecture with attention");
    expect(offs).not.toBeNull();
    expect(flat.slice(offs!.start, offs!.end)).toContain("transformer");
    expect(flat.slice(offs!.start, offs!.end)).toContain("attention");
  });

  it("정규식 메타문자를 이스케이프한다(오탐·throw 없음)", () => {
    const flat = "the loss is l(x) = a*x + b (see eq. 3)".toLowerCase();
    const offs = findQuoteOffsets(flat, "l(x) = a*x + b");
    expect(offs).not.toBeNull();
  });

  it("줄 경계 공백 소실(glue)을 \\s*로 관용한다 — 리더 textmap이 두 줄을 붙여도 매칭", () => {
    // 실사고: 리더 textmap은 hasEOL이 아니라 y겹침(LINE_EPS)으로 줄바꿈을 추정해, 줄 여백이 먹히면
    // "neural"과 "language"를 공백 없이 붙인다("neurallanguage"). \s+(공백 1개 이상 필수)는 여기서
    // 실패했다(밑줄 미표시의 지배 원인 — probe 실측 exact 40% → \s* 100%). \s*는 이 경계를 관용해야 한다.
    const flat = "we study scaling laws for neurallanguage models in depth".toLowerCase();
    const offs = findQuoteOffsets(flat, "scaling laws for neural language models");
    expect(offs).not.toBeNull();
    expect(flat.slice(offs!.start, offs!.end)).toContain("scaling");
    expect(flat.slice(offs!.start, offs!.end)).toContain("models");
  });

  it("없는 인용은 null", () => {
    expect(findQuoteOffsets("hello world", "nonexistent phrase")).toBeNull();
  });

  it("너무 짧은 인용(<3자)은 null", () => {
    expect(findQuoteOffsets("abcdef", "ab")).toBeNull();
  });
});

describe("anchor-layer/findNearOffsets", () => {
  it("표현 변형이라도 도입부(앞 토큰)로 시작 위치를 근사한다", () => {
    // near: 원문은 "we propose a novel framework for efficient retrieval",
    //       인용은 "we propose a novel framework that retrieves efficiently"(뒷부분 변형).
    const flat = "in this paper we propose a novel framework for efficient retrieval of documents".toLowerCase();
    const offs = findNearOffsets(flat, "we propose a novel framework that retrieves efficiently");
    expect(offs).not.toBeNull();
    expect(flat.slice(offs!.start).startsWith("we propose a novel framework")).toBe(true);
  });

  it("도입부가 glue(공백 소실)여도 \\s*로 시작 위치를 잡는다", () => {
    // near 앵커도 리더 textmap glue를 겪는다 — 도입부 "we propose a"가 "weproposea"로 붙어도 잡아야.
    const flat = "in this paper weproposea novel framework for efficient retrieval".toLowerCase();
    const offs = findNearOffsets(flat, "we propose a novel framework that retrieves efficiently");
    expect(offs).not.toBeNull();
  });

  it("도입부도 없으면 null", () => {
    expect(findNearOffsets("unrelated content entirely here", "we propose a novel framework")).toBeNull();
  });

  it("토큰이 3개 미만이면 null(우연 매칭 방지)", () => {
    expect(findNearOffsets("some text", "two words")).toBeNull();
  });
});

describe("anchor-layer/normalizeKey", () => {
  it("공백 정규화 + 소문자(펄스 매칭 키 안정)", () => {
    expect(normalizeKey("  Scaling   Laws\nFor Models ")).toBe("scaling laws for models");
    // buildForPage와 펄스가 같은 규칙을 써야 data-anchor-key가 일치한다.
    expect(normalizeKey("A B")).toBe(normalizeKey("a  b"));
  });
});
