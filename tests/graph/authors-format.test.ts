import { describe, it, expect } from "vitest";
import { authorLabel } from "@/graph/authors-format";

describe("authorLabel — 제1저자 외 N명", () => {
  it("단독 저자는 이름만", () => {
    expect(authorLabel("Vaswani", 1)).toBe("Vaswani");
  });
  it("여러 저자는 '외 N명'", () => {
    expect(authorLabel("Vaswani", 8)).toBe("Vaswani 외 7명");
  });
  it("2명은 외 1명", () => {
    expect(authorLabel("Devlin", 2)).toBe("Devlin 외 1명");
  });
  it("제1저자 없으면 null", () => {
    expect(authorLabel(null, 0)).toBeNull();
    expect(authorLabel(null, 5)).toBeNull();
  });
  it("count가 0이나 1 미만이어도 이름 있으면 이름만", () => {
    expect(authorLabel("Solo", 0)).toBe("Solo");
  });
});
