/**
 * 사람 보기(엔티티 지도 스펙 §9 · 11-15 기관·저자 리뉴얼 시안) 순수 계산 — 앵커별 순위 · 떠오름 · 카드의 앵커 줄·관계 줄 · 보이는 별.
 */
import { describe, it, expect } from "vitest";
import { peopleByAnchor, risingOf, anchorCountsOf, relatedOf, entityStars, pickEntity, PEOPLE_TOP_N, RISING_MIN } from "@/graph/people-lens";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import type { EntityMap, EntityNode } from "@/entity-map/types";

/** citedBy = 서재 인용(그 논문들을 인용한 서재 논문 수) · inLoad = 옛 지도의 저자 쌍 합계 — 줄은 citedBy만 본다(픽스처는 둘을 거꾸로 둔다). */
const node = (id: string, name: string, paperIds: string[], years: number[], citedBy = 0, inLoad = 0): EntityNode => ({
  id, kind: "institution", slug: id, name, papers: paperIds.length, fractional: paperIds.length, paperIds, years,
  medianYear: null, span: null, anchorShare: [], dominant: null, parentId: null, hullGroup: null, selfCites: 0, inLoad, outLoad: 0, citedBy,
});
const paper = (anchorIdx: number | null, year = 2025) => ({ title: "t", year, slug: "s", anchorIdx });

function fixture(): EntityMap {
  return {
    lens: "institution", collapsed: true, others: { count: 0, list: [] }, years: { min: 2020, max: 2026, histogram: {} },
    anchors: [{ id: "a0", name: "Agents", hue: "#6f9dff" }, { id: "a1", name: "Memory", hue: "#5ecb8a" }],
    papers: { p1: paper(0, 2026), p2: paper(0, 2026), p3: paper(1, 2024), p4: paper(null, 2026), p5: paper(0, 2025), p6: paper(0, 2026) },
    nodes: [
      node("A", "Alpha", ["p1", "p2", "p3"], [2024, 2026, 2026], 3, 9),
      node("B", "Beta", ["p5", "p6"], [2025, 2026], 9, 3),
      node("C", "Gamma", ["p4"], [2026]),
    ],
    edges: [
      { source: "A", target: "B", kind: "cite", count: 2, weight: 2, norm: 1, shown: true, evidence: [] },
      { source: "B", target: "A", kind: "cite", count: 5, weight: 5, norm: 1, shown: true, evidence: [] },
      { source: "A", target: "C", kind: "move", count: 1, weight: 1, norm: 1, shown: true, evidence: [] },
      { source: "A", target: "Z", kind: "cite", count: 9, weight: 9, norm: 1, shown: true, evidence: [] }, // 문턱 미달 상대 — 빠진다
    ],
    layouts: { time: {}, force: {} }, hulls: [],
  };
}

describe("앵커별 순위 — 그 앵커에 든 논문 수 → 서재 인용 → 이름", () => {
  it("앵커 순서 뒤 잔여, 같은 편수면 서재 인용이 많은 쪽이 먼저, 그 앵커 논문 0이면 줄에 서지 않는다", () => {
    const s = peopleByAnchor(fixture(), 2026);
    expect(s.map((x) => x.name)).toEqual(["Agents", "Memory", RESIDUAL_ANCHOR.name]);
    expect(s[0].rows.map((r) => [r.name, r.inAnchor, r.papers, r.citedBy])).toEqual([["Beta", 2, 2, 9], ["Alpha", 2, 3, 3]]);
    expect(s[1].rows.map((r) => r.name)).toEqual(["Alpha"]);
    expect(s[2].rows.map((r) => r.name)).toEqual(["Gamma"]);
  });
  it("topN을 넘는 수는 more로 센다(숨기지 않는다)", () => {
    const s = peopleByAnchor(fixture(), 2026, 1);
    expect([s[0].rows.length, s[0].more]).toEqual([1, 1]);
    expect(PEOPLE_TOP_N).toBe(5);
  });
});

describe("줄의 올해·떠오름 = 그 앵커 논문만(줄의 편수와 같은 범위 — 2026-11-26)", () => {
  it("다른 앵커의 올해 논문으로 이 줄에 떠오름을 붙이지 않는다(Agent Memory 줄 Fei-Yu Xiong '1편 · 올해 2편' — 그 1편은 올해 논문이 아니었다)", () => {
    const [agents, memory] = peopleByAnchor(fixture(), 2026);
    const inAgents = agents.rows.find((r) => r.name === "Alpha")!;
    expect([inAgents.inAnchor, inAgents.thisYear, inAgents.rising]).toEqual([2, 2, true]); // p1·p2 둘 다 2026
    const inMemory = memory.rows.find((r) => r.name === "Alpha")!;
    expect([inMemory.inAnchor, inMemory.papers, inMemory.thisYear, inMemory.rising]).toEqual([1, 3, 0, false]); // p3은 2024 — 전체로는 3편 중 2편이 올해
    expect(risingOf(fixture().nodes[0].years, 2026).rising).toBe(true); // 카드(전체 기준)는 그대로 떠오름
  });
});

describe("떠오름 — 올해 논문이 문턱 이상이고 전체의 절반 이상", () => {
  it("올해 2편·전체 3편이면 떠오름, 올해 1편이면 아님, 올해 2편이라도 전체 5편이면 아님", () => {
    expect(RISING_MIN).toBe(2);
    expect(risingOf([2026, 2026, 2024], 2026)).toEqual({ thisYear: 2, rising: true });
    expect(risingOf([2025, 2026], 2026)).toEqual({ thisYear: 1, rising: false });
    expect(risingOf([2026, 2026, 2021, 2022, 2023], 2026)).toEqual({ thisYear: 2, rising: false });
  });
});

describe("카드 — 앵커 줄 · 관계 줄 · 보이는 별", () => {
  it("앵커 줄은 편수 많은 순, 잔여는 이름·색이 잔여 표 그대로", () => {
    const m = fixture();
    expect(anchorCountsOf(m, m.nodes[0]).map((a) => [a.name, a.count])).toEqual([["Agents", 2], ["Memory", 1]]);
    expect(anchorCountsOf(m, m.nodes[2])).toEqual([{ anchorIdx: null, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue, count: 1 }]);
  });
  it("관계 줄은 그 종류만, 편수 많은 순, 나가는 쪽 표시, 지도 노드가 아닌 상대는 뺀다", () => {
    const m = fixture();
    expect(relatedOf(m, "A", "cite").map((r) => [r.name, r.count, r.out])).toEqual([["Beta", 5, false], ["Beta", 2, true]]);
    expect(relatedOf(m, "A", "move")).toEqual([{ id: "C", name: "Gamma", count: 1, out: true }]);
    expect(relatedOf(m, "C", "coauthor")).toEqual([]);
  });
  it("보이는 별 = 지도에 떠 있는 논문만", () => {
    expect(entityStars({ paperIds: ["p1", "p2", "p3"] }, new Set(["p1", "p3"]))).toEqual(["p1", "p3"]);
  });
});

describe("하늘의 앵커 순서(지도 보기 구조 2026-11-18) · 주소의 ent= — id와 slug", () => {
  it("절 순서는 하늘 순서를 따른다(색 순서가 아니라) · 잔여는 늘 맨 끝", () => {
    const s = peopleByAnchor(fixture(), 2026, PEOPLE_TOP_N, ["a1", "a0"]);
    expect(s.map((x) => x.name)).toEqual(["Memory", "Agents", RESIDUAL_ANCHOR.name]);
    // 순서가 없으면 예전 그대로(앵커 목록 순서)
    expect(peopleByAnchor(fixture(), 2026).map((x) => x.name)).toEqual(["Agents", "Memory", RESIDUAL_ANCHOR.name]);
  });

  it("pickEntity — ent=가 id든 slug든 찾는다(`?mode=entity&ent=openai`가 조용히 무시되던 것) · 없으면 null", () => {
    const map = fixture();
    map.nodes[0] = { ...map.nodes[0], id: "uuid-alpha", slug: "openai" };
    expect(pickEntity(map, "uuid-alpha")?.name).toBe("Alpha");
    expect(pickEntity(map, "openai")?.name).toBe("Alpha");
    expect(pickEntity(map, "nope")).toBeNull();
    expect(pickEntity(null, "openai")).toBeNull();
    expect(pickEntity(map, null)).toBeNull();
  });
});
