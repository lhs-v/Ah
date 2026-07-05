import { describe, it, expect } from "vitest";
import { sortHighlights } from "@/highlights/sort";

const h = (page: number, y1: number, x1: number, id: string, dims: { width: number; height: number } = { width: 800, height: 1100 }) => ({
  id,
  page,
  position: { boundingRect: { x1, y1, x2: x1 + 10, y2: y1 + 10, ...dims, pageNumber: page } },
});

describe("sortHighlights", () => {
  it("페이지 → 세로(y1) → 가로(x1) 순으로 정렬한다", () => {
    const sorted = sortHighlights([h(2, 50, 0, "c"), h(1, 300, 0, "b"), h(1, 100, 0, "a"), h(1, 100, 5, "a2")]);
    expect(sorted.map((x) => x.id)).toEqual(["a", "a2", "b", "c"]);
  });

  it("boundingRect가 없는 행은 페이지 내 맨 뒤로 보낸다", () => {
    const broken = { id: "z", page: 1, position: {} };
    const sorted = sortHighlights([broken, h(1, 100, 0, "a")]);
    expect(sorted.map((x) => x.id)).toEqual(["a", "z"]);
  });

  it("다른 줌 배율에서 만든 하이라이트도 논리 위치로 비교한다 (정규화)", () => {
    // A: 논리 y=0.4, 50% 줌 (height 550 → y1 220) / B: 논리 y=0.3, 150% 줌 (height 1650 → y1 495)
    // 원시 y1 비교면 A(220) < B(495)로 잘못 정렬되지만, 정규화하면 B(0.3) < A(0.4)가 맞다
    const a = h(1, 220, 0, "a-lower", { width: 400, height: 550 });
    const b = h(1, 495, 0, "b-upper", { width: 1200, height: 1650 });
    const sorted = sortHighlights([a, b]);
    expect(sorted.map((x) => x.id)).toEqual(["b-upper", "a-lower"]);
  });
});
