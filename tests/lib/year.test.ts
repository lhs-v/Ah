import { describe, expect, it } from "vitest";
import { yearOf, yearStr } from "@/lib/year";

// 연도 파싱 한 벌(감사 A71) — publicationDate 앞 4자리가 숫자일 때만 연도다.
describe("yearOf / yearStr", () => {
  it("정상 날짜·연도만·연-월", () => {
    expect(yearOf("2021-03-01")).toBe(2021);
    expect(yearOf("2021")).toBe(2021);
    expect(yearOf("2017-06")).toBe(2017);
    expect(yearStr("2021-03-01")).toBe("2021");
  });
  it("null·빈 문자열은 null", () => {
    expect(yearOf(null)).toBeNull();
    expect(yearOf(undefined)).toBeNull();
    expect(yearOf("")).toBeNull();
    expect(yearStr(null)).toBeNull();
  });
  it("형식 밖(\"n.d.\"·\"Unknown\"·3자리)은 null — 전엔 slice(0,4)가 \"n.d.\"·\"Unkn\"을 연도로 통과시켰다", () => {
    expect(yearOf("n.d.")).toBeNull();
    expect(yearStr("n.d.")).toBeNull();
    expect(yearStr("Unknown")).toBeNull();
    expect(yearOf("202")).toBeNull();
    expect(yearOf("20a1-01-01")).toBeNull();
  });
  it("\"2024-13\"처럼 월이 틀려도 연도 머리는 유효 — 월 검증은 이 함수의 일이 아니다", () => {
    expect(yearOf("2024-13")).toBe(2024);
    expect(yearStr("2024-13")).toBe("2024");
  });
  it("yearStr은 앞 4자리를 그대로(0 패딩 보존), yearOf는 그 수", () => {
    expect(yearStr("0999-01-01")).toBe("0999");
    expect(yearOf("0999-01-01")).toBe(999);
  });
});
