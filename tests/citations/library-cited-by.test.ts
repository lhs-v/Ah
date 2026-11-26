/**
 * 서재 인용 한 정의(src/citations/library-cited-by.ts) — 이 논문들을 인용한 서재 논문 수.
 * 2026-11-26 사용자 "서재 인용은 무엇을 의미하지? 서재 내에서 인용된 총합인가?" — 사람 보기만 옛 지도의 저자 쌍 합계였다.
 */
import { describe, it, expect } from "vitest";
import { citersByCited, libraryCitedBy } from "@/citations/library-cited-by";

const cites = [
  { citing: "x", cited: "p1" },
  { citing: "x", cited: "p2" }, // 같은 논문 x가 둘을 인용 — 한 번
  { citing: "y", cited: "p2" },
  { citing: "p1", cited: "p2" }, // 이 논문들끼리 — 세지 않는다
  { citing: "z", cited: "q" }, // 다른 논문 — 상관없다
];

describe("libraryCitedBy — 이 논문들을 인용한 서재 논문 수", () => {
  it("인용한 논문 하나는 한 번 · 이 논문들끼리의 인용은 빼고 · 인용이 없으면 0", () => {
    const by = citersByCited(cites);
    expect(libraryCitedBy(["p1", "p2"], by)).toBe(2); // x · y (p1→p2는 자기 논문)
    expect(libraryCitedBy(["p2"], by)).toBe(3); // x · y · p1 — p1은 이 묶음 밖
    expect(libraryCitedBy(["nobody"], by)).toBe(0);
    expect(libraryCitedBy([], by)).toBe(0);
  });

  it("논문 하나면 그 논문의 인용 행 수와 같다(홈 다음 읽기의 서재 인용 — citedId 빈도)", () => {
    const by = citersByCited(cites);
    for (const p of ["p1", "p2", "q"]) expect(libraryCitedBy([p], by)).toBe(cites.filter((c) => c.cited === p).length);
  });
});
