/**
 * 서재 인용 한 정의(src/citations/library-cited-by.ts) — 이 논문들을 인용한 서재 논문 수.
 * 2026-11-26 사용자 "서재 인용은 무엇을 의미하지? 서재 내에서 인용된 총합인가?" — 사람 보기만 옛 지도의 저자 쌍 합계였다.
 */
import { describe, it, expect } from "vitest";
import { citersByCited, libraryCitedBy, libraryCitesBetween } from "@/citations/library-cited-by";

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

describe("libraryCitesBetween — 엔티티 사이의 서재 인용(카드 `서재 안에서 오간 인용`)", () => {
  // 논문: a1·a2 = A · b1 = B · ab = A·B 함께 · c1 = C
  const entitiesOf = new Map<string, string[]>([["a1", ["A"]], ["a2", ["A"]], ["b1", ["B"]], ["ab", ["A", "B"]], ["c1", ["C"]]]);
  const papersOf = new Map<string, Set<string>>([["A", new Set(["a1", "a2", "ab"])], ["B", new Set(["b1", "ab"])], ["C", new Set(["c1"])]]);
  const rel = (m: Map<string, { id: string; out: boolean; papers: number }[]>, e: string) =>
    (m.get(e) ?? []).map((r) => `${r.out ? "→" : "←"}${r.id}:${r.papers}`).sort();

  it("편수 = 인용한 논문 수(논문 쌍이 아니다) · 나가는 쪽과 들어오는 쪽이 같은 수", () => {
    // B의 b1이 A의 a1·a2를 인용 — 쌍은 둘, 인용한 논문은 b1 하나
    const m = libraryCitesBetween([{ citing: "b1", cited: "a1" }, { citing: "b1", cited: "a2" }], entitiesOf, papersOf);
    expect(rel(m, "A")).toEqual(["←B:1"]);
    expect(rel(m, "B")).toEqual(["→A:1"]);
  });

  it("인용받는 쪽 자기 논문은 세지 않는다(A·B 함께 쓴 ab가 A의 a1을 인용 = A의 자기 인용 · B → A로는 세지 않는다) · 다른 쪽으로는 센다", () => {
    const m = libraryCitesBetween([{ citing: "ab", cited: "a1" }, { citing: "ab", cited: "c1" }], entitiesOf, papersOf);
    expect(rel(m, "A")).toEqual(["→C:1"]);
    expect(rel(m, "B")).toEqual(["→C:1"]);
    expect(rel(m, "C")).toEqual(["←A:1", "←B:1"]);
  });

  it("엔티티가 없는 논문(문턱 미달 등)은 어느 쪽에도 서지 않는다 · 같은 쌍이 두 번 와도 한 번", () => {
    const m = libraryCitesBetween([{ citing: "zz", cited: "a1" }, { citing: "c1", cited: "a1" }, { citing: "c1", cited: "a1" }], entitiesOf, papersOf);
    expect(rel(m, "A")).toEqual(["←C:1"]);
  });
});
