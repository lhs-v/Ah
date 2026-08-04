import { describe, it, expect } from "vitest";
import { parsePassMode } from "@/notes/pass-mode";

describe("parsePassMode", () => {
  it("인자 없으면 both(기존 동작 — A→B 연속)", () => {
    expect(parsePassMode(null)).toBe("both");
  });

  it("a·b·both를 그대로 받는다", () => {
    expect(parsePassMode("a")).toBe("a");
    expect(parsePassMode("b")).toBe("b");
    expect(parsePassMode("both")).toBe("both");
  });

  it("모르는 값은 throw(오타로 엉뚱한 pass가 도는 것 차단 — 구독 소모)", () => {
    expect(() => parsePassMode("A")).toThrow();
    expect(() => parsePassMode("ab")).toThrow();
    expect(() => parsePassMode("")).toThrow();
  });
});
