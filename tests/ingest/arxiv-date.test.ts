import { describe, it, expect } from "vitest";
import { arxivMonthDate } from "@/ingest/arxiv-date";

describe("arxivMonthDate — arXiv YYMM 폴백 날짜 유도", () => {
  it("신형 4자리+4자리: 2103.14030 → 2021-03-01", () => {
    expect(arxivMonthDate("2103.14030")).toBe("2021-03-01");
  });

  it("신형 4자리+5자리: 1810.04805 → 2018-10-01", () => {
    expect(arxivMonthDate("1810.04805")).toBe("2018-10-01");
  });

  it("2000년대 초반: 0301.0001 → 2003-01-01", () => {
    expect(arxivMonthDate("0301.0001")).toBe("2003-01-01");
  });

  it("13월 방어: 9913.1234 → null", () => {
    expect(arxivMonthDate("9913.1234")).toBeNull();
  });

  it("00월 방어: 2100.1234 → null", () => {
    expect(arxivMonthDate("2100.1234")).toBeNull();
  });

  it("구형 주제 분류 ID (hep-th/9901001) → null", () => {
    expect(arxivMonthDate("hep-th/9901001")).toBeNull();
  });

  it("구형 math 카테고리: math/0602117 → null", () => {
    expect(arxivMonthDate("math/0602117")).toBeNull();
  });

  it("null 입력 → null", () => {
    expect(arxivMonthDate(null)).toBeNull();
  });

  it("빈 문자열 → null", () => {
    expect(arxivMonthDate("")).toBeNull();
  });

  it("완전히 다른 포맷 → null", () => {
    expect(arxivMonthDate("not-an-id")).toBeNull();
  });
});
