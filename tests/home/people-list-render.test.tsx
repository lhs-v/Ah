/**
 * 지도 `기관·저자로 찾기` 목록 줄·카드의 숫자 글(엔티티 지도 스펙 §9.1 · 2026-11-26 사용자 "몇 편 · 서재 인용 · 올해 몇 편이 각각 무엇을 의미하지").
 * 줄 = 그 앵커 기준(`이 앵커 N편` · 떠오름 `올해 K편`) + 그 사람·곳 전체(`전체 M편` — 더 많을 때만 · `서재 인용 C`) · 카드 = 전체 기준.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PeopleCard, PeopleList } from "@/app/graph/people-view";
import type { EntityMap, EntityNode } from "@/entity-map/types";

const noop = () => {};
const visible = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const node = (id: string, name: string, paperIds: string[], years: number[], citedBy: number, inLoad: number): EntityNode => ({
  id, kind: "author", slug: id, name, papers: paperIds.length, fractional: paperIds.length, paperIds, years, medianYear: null, span: [years[0], years[years.length - 1]],
  anchorShare: [], dominant: null, parentId: null, hullGroup: null, selfCites: 0, inLoad, outLoad: 0, citedBy,
});
const paper = (anchorIdx: number | null, year: number) => ({ title: `P${year}`, year, slug: "s", anchorIdx });
/** Lee: Agents 2편(둘 다 2026) + Memory 1편(2024) · Kim: Agents 2편(전부) — 서재 인용 citedBy와 옛 합계 inLoad를 다르게 둔다. */
const map: EntityMap = {
  lens: "author", collapsed: true, others: { count: 0, list: [] }, years: { min: 2024, max: 2026, histogram: {} },
  anchors: [{ id: "a0", name: "Agents", hue: "#6f9dff" }, { id: "a1", name: "Agent Memory", hue: "#5ecb8a" }],
  papers: { p1: paper(0, 2026), p2: paper(0, 2026), p3: paper(1, 2024), p4: paper(0, 2023), p5: paper(0, 2024) },
  nodes: [node("lee", "Lee", ["p3", "p1", "p2"], [2024, 2026, 2026], 7, 2688), node("kim", "Kim", ["p4", "p5"], [2023, 2024], 4, 12)],
  edges: [], layouts: { time: {}, force: {} }, hulls: [],
};
/** 절(앵커 이름 줄) 사이의 보이는 글 — 그 절의 줄들. */
function section(text: string, name: string, next?: string): string {
  const from = text.indexOf(` ${name} `);
  expect(from).toBeGreaterThan(-1);
  return text.slice(from, next ? text.indexOf(` ${next} `, from + name.length) : undefined);
}

describe("목록 줄 — 그 앵커 기준 + 전체", () => {
  const text = visible(renderToStaticMarkup(
    <PeopleList map={map} lens="author" onLens={noop} onSelect={noop} nowYear={2026} loading={false} variant="side" onClose={noop} />,
  ));
  const agents = section(text, "Agents", "Agent Memory");
  const memory = section(text, "Agent Memory");

  it("첫 숫자는 `이 앵커 N편` · 전체가 더 많으면 `전체 M편`을 곁에 · 전부 이 앵커면 전체는 적지 않는다", () => {
    expect(agents).toMatch(/Lee 이 앵커 2편 올해 2편 전체 3편 서재 인용 7/);
    expect(agents).toMatch(/Kim 이 앵커 2편 서재 인용 4/);
    expect(agents).not.toContain("전체 2편");
    expect(memory).toMatch(/Lee 이 앵커 1편 전체 3편 서재 인용 7/);
  });

  it("올해(떠오름)는 그 앵커 논문만 — 다른 앵커의 올해 논문으로 이 줄에 붙지 않는다", () => {
    expect(memory).not.toContain("올해");
  });

  it("서재 인용은 그 논문들을 인용한 서재 논문 수 — 옛 저자 쌍 합계(2688)는 어디에도 없다 · 머리에 순위와 뜻", () => {
    expect(text).not.toContain("2688");
    expect(text).toContain("서재 인용(그 논문들을 인용한 서재 논문 수 · 자기 논문 제외)");
  });
});

describe("카드 — 전체 기준", () => {
  it("서재 인용 = citedBy · 떠오름은 전체 논문 기준(3편 중 올해 2편)", () => {
    const html = renderToStaticMarkup(
      <PeopleCard map={map} node={map.nodes[0]} nowYear={2026} onsky={3} onBack={noop} onClose={noop} onSelect={noop} onPickPaper={noop} variant="side" />,
    );
    const text = visible(html);
    expect(text).toContain("논문 3편");
    expect(text).toContain("서재 인용 7");
    expect(text).not.toContain("2688");
    expect(text).toContain("올해 2편");
    expect(html).toContain('title="떠오름 — 올해 논문이 2편 이상이고 전체 논문의 절반 이상"');
  });
});
