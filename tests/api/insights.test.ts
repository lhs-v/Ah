import { describe, it, expect } from "vitest";
import { parseInsightBody } from "@/app/api/insights/validate";

describe("parseInsightBody", () => {
  it("정상 바디를 통과시킨다", () => {
    expect(parseInsightBody({ citingId: "a", citedId: "b" })).toEqual({ citingId: "a", citedId: "b" });
  });
  it("필드 누락·비문자열·자기참조를 거른다", () => {
    expect(parseInsightBody({ citingId: "a" })).toBeNull();
    expect(parseInsightBody({ citingId: 1, citedId: "b" })).toBeNull();
    expect(parseInsightBody({ citingId: "a", citedId: "a" })).toBeNull();
    expect(parseInsightBody({ citingId: "", citedId: "b" })).toBeNull();
    expect(parseInsightBody(null)).toBeNull();
  });
});
