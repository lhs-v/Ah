/**
 * 사람 보기(엔티티 지도 스펙 §9 · 11-15 기관·저자 리뉴얼 시안) 순수 계산 — 앵커별 순위 · 떠오름 · 카드의 앵커 줄·관계 줄 · 보이는 별.
 */
import { describe, it, expect } from "vitest";
import { peopleByAnchor, risingOf, anchorCountsOf, relatedOf, citeRowsOf, entityStars, pickEntity, PEOPLE_TOP_N, RISING_MIN } from "@/graph/people-lens";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import type { EntityMap, EntityNode } from "@/entity-map/types";

/** citedBy = 서재 인용(그 논문들을 인용한 서재 논문 수) · inLoad = 옛 지도의 저자 쌍 합계 — 줄은 citedBy만 본다(픽스처는 둘을 거꾸로 둔다). */
const node = (id: string, name: string, paperIds: string[], years: number[], citedBy = 0, inLoad = 0): EntityNode => ({
  id, kind: "institution", slug: id, name, papers: paperIds.length, fractional: paperIds.length, paperIds, years,
  medianYear: null, span: null, anchorShare: [], dominant: null, parentId: null, hullGroup: null, selfCites: 0, inLoad, outLoad: 0, citedBy, citeRelations: [],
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

describe("줄의 올해·떠오름 = 그 엔티티 전체 논문(카드와 같은 수 — 사용자 2026-11-26 \"전체 논문으로 올해 논문이 더 가치\")", () => {
  it("앵커 줄마다 같은 수 — 줄의 `이 앵커 N편`과 따로, `전체 M편` 곁에 선다(화면 순서는 people-list-render)", () => {
    const [agents, memory] = peopleByAnchor(fixture(), 2026);
    const inAgents = agents.rows.find((r) => r.name === "Alpha")!;
    const inMemory = memory.rows.find((r) => r.name === "Alpha")!;
    expect([inAgents.inAnchor, inAgents.papers, inAgents.thisYear, inAgents.rising]).toEqual([2, 3, 2, true]);
    expect([inMemory.inAnchor, inMemory.papers, inMemory.thisYear, inMemory.rising]).toEqual([1, 3, 2, true]); // p3(2024)만 이 앵커 — 올해는 전체 3편 중 2편
    expect(risingOf(fixture().nodes[0].years, 2026)).toEqual({ thisYear: 2, rising: true }); // 카드와 같은 셈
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
  it("관계 줄(이동·공저)은 그 종류만, 많은 순, 나가는 쪽 표시", () => {
    const m = fixture();
    expect(relatedOf(m, "A", "move")).toEqual([{ id: "C", name: "Gamma", count: 1, out: true }]);
    expect(relatedOf(m, "C", "coauthor")).toEqual([]);
  });
  it("오간 인용 줄 = 노드의 citeRelations(인용한 논문 수 — 서버가 센 순서 그대로) · 이름을 붙이고 지도 노드가 아닌 상대는 뺀다 · 선(하중 쌍 수)은 보지 않는다", () => {
    const m = fixture();
    m.nodes[0] = { ...m.nodes[0], citeRelations: [{ id: "B", out: false, papers: 3 }, { id: "Z", out: true, papers: 2 }, { id: "B", out: true, papers: 1 }] };
    expect(citeRowsOf(m, m.nodes[0])).toEqual([{ id: "B", name: "Beta", count: 3, out: false }, { id: "B", name: "Beta", count: 1, out: true }]);
    expect(citeRowsOf(m, m.nodes[1])).toEqual([]); // 픽스처의 cite 선(B → A 5)이 있어도 citeRelations가 비면 없다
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
