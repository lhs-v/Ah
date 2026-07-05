import { describe, it, expect } from "vitest";
import { sortHighlights } from "@/highlights/sort";

const h = (page: number, y1: number, x1: number, id: string) => ({
  id,
  page,
  position: { boundingRect: { x1, y1, x2: x1 + 10, y2: y1 + 10, width: 800, height: 1100, pageNumber: page } },
});

describe("sortHighlights", () => {
  it("페이지 → 세로(y1) → 가로(x1) 순으로 정렬한다", () => {
    const sorted = sortHighlights([h(2, 50, 0, "c"), h(1, 300, 0, "b"), h(1, 100, 0, "a"), h(1, 100, 5, "a2")].map((x) => x));
    expect(sorted.map((x) => x.id)).toEqual(["a", "a2", "b", "c"]);
  });

  it("boundingRect가 없는 행은 페이지 내 맨 뒤로 보낸다", () => {
    const broken = { id: "z", page: 1, position: {} };
    const sorted = sortHighlights([broken, h(1, 100, 0, "a")]);
    expect(sorted.map((x) => x.id)).toEqual(["a", "z"]);
  });
});
