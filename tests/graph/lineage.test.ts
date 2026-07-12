import { describe, it, expect } from "vitest";
import { directCitationNeighbors } from "@/graph/lineage";

type Row = { srcId: string; dstId: string; type: string };
// A(2015) → 인용 → B(2013): A가 후손, B가 조상. edges는 정렬되어 저장(src<=dst).
const tOf = new Map([["A", 2015], ["B", 2013], ["C", 2018]]);

describe("directCitationNeighbors — 방향 도출", () => {
  it("나(A)보다 과거(B)는 조상, 미래(C)는 후손으로 가른다", () => {
    // A는 B를 인용, C는 A를 인용. edges 정렬: (A,B)? A>B이므로 (B,A); (A,C) A<C.
    const edgeRows: Row[] = [
      { srcId: "B", dstId: "A", type: "citation" },
      { srcId: "A", dstId: "C", type: "citation" },
    ];
    const { ancestors, descendants } = directCitationNeighbors("A", edgeRows, tOf);
    expect(ancestors).toEqual(["B"]);
    expect(descendants).toEqual(["C"]);
  });

  it("citation이 아닌 엣지는 무시한다", () => {
    const edgeRows: Row[] = [{ srcId: "B", dstId: "A", type: "semantic" }];
    const { ancestors, descendants } = directCitationNeighbors("A", edgeRows, tOf);
    expect(ancestors).toEqual([]);
    expect(descendants).toEqual([]);
  });

  it("동시점(t 동일)·무날짜(null) 이웃은 방향 미상이라 양쪽 어디에도 넣지 않는다", () => {
    const tMap = new Map([["A", 2015], ["D", 2015], ["E", null as number | null]]);
    const edgeRows: Row[] = [
      { srcId: "A", dstId: "D", type: "citation" },
      { srcId: "A", dstId: "E", type: "citation" },
    ];
    const { ancestors, descendants } = directCitationNeighbors("A", edgeRows, tMap);
    expect(ancestors).toEqual([]);
    expect(descendants).toEqual([]);
  });

  it("기준 노드(selfId)의 t가 없으면 빈 결과를 반환한다", () => {
    const tMap = new Map<string, number | null>([["B", 2013]]); // A 없음
    const edgeRows: Row[] = [{ srcId: "B", dstId: "A", type: "citation" }];
    const { ancestors, descendants } = directCitationNeighbors("A", edgeRows, tMap);
    expect(ancestors).toEqual([]);
    expect(descendants).toEqual([]);
  });
});
