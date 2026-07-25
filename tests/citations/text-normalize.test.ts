import { describe, it, expect } from "vitest";
import { dehyphenate, normalizeQuotes, normalizeForMatch } from "@/citations/text-normalize";

describe("text-normalize", () => {
  it("줄바꿈 하이픈을 접합한다(PDF 추출물 실사례)", () => {
    expect(dehyphenate("con- fidence threshold")).toBe("confidence threshold");
    expect(dehyphenate("encoder- decoder")).toBe("encoderdecoder"); // 하이픈+공백 = 분절 → 접합
    expect(dehyphenate("state- of-the-art")).toBe("stateof-the-art");
  });
  it("진짜 복합어 하이픈은 보존한다(공백 없는 하이픈)", () => {
    expect(dehyphenate("feed-forward network")).toBe("feed-forward network");
    expect(dehyphenate("multi-head attention")).toBe("multi-head attention");
  });
  it("곡선따옴표·대시를 ASCII로", () => {
    expect(normalizeQuotes("“division of labour”")).toBe('"division of labour"');
    expect(normalizeQuotes("‘x’")).toBe("'x'");
    expect(normalizeQuotes("- 2.38%")).toBe("- 2.38%"); // 일반 하이픈은 불변
    expect(normalizeQuotes("− 2.38%")).toBe("- 2.38%"); // 유니코드 마이너스 → ASCII
  });
  it("normalizeForMatch는 공백·하이픈·따옴표를 모두 관용하고 소문자화", () => {
    const a = normalizeForMatch("“Con- fidence”  Threshold");
    const b = normalizeForMatch('"confidence" threshold');
    expect(a).toBe(b);
  });
});
