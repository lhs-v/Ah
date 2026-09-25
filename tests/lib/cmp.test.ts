import { describe, expect, it } from "vitest";
import { cmpStr } from "@/lib/cmp";

// 코드유닛 비교기 한 벌(감사 A68) — 17벌 사본이 이 함수로 합쳐졌다.
describe("cmpStr", () => {
  it("UTF-16 코드유닛 순서(대문자가 소문자보다 앞, 로케일 무관)", () => {
    expect(cmpStr("B", "a")).toBe(-1);
    expect(cmpStr("a", "a")).toBe(0);
    expect(cmpStr("b", "a")).toBe(1);
  });
  it("localeCompare와 갈리는 입력에서 코드유닛 쪽을 따른다", () => {
    expect(["b", "B", "a", "A"].sort(cmpStr)).toEqual(["A", "B", "a", "b"]);
    expect(["가", "z", "Z"].sort(cmpStr)).toEqual(["Z", "z", "가"]);
  });
});
