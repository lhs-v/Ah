import { describe, it, expect } from "vitest";
import { buildVenueCard } from "@/insights/venue-card";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";

type N = { id: string; title: string; venueSlug: string | null; venueShort: string | null; t: number | null; citationCount: number | null; anchorId: string | null; anchorName: string | null; anchorHue: string };
type L = { source: string; target: string; type: string; tier?: string };
const N = (id: string, slug: string | null, t: number, cc: number): N => ({ id, title: id.toUpperCase(), venueSlug: slug, venueShort: slug, t, citationCount: cc, anchorId: "unknown", anchorName: "Unknown", anchorHue: "#888888" });

describe("buildVenueCard", () => {
  const nodes: N[] = [
    N("a", "neurips", 2017, 100), N("b", "neurips", 2020, 50), N("c", "neurips", 2023, 10),
    N("x", "iclr", 2019, 30), N("u", null, 2024, 5),
  ];
  const links: L[] = [
    { source: "x", target: "a", type: "cites", tier: "load" },
    { source: "u", target: "a", type: "cites", tier: "load" },
    { source: "a", target: "x", type: "cites", tier: "load" },
  ];
  it("편수·연도범위·최초/최신 논문", () => {
    const card = buildVenueCard("neurips", nodes, links)!;
    expect(card.count).toBe(3);
    expect(card.yearMin).toBe(2017);
    expect(card.yearMax).toBe(2023);
    expect(card.earliest.id).toBe("a");
    expect(card.latest.id).toBe("c");
  });
  it("shortName = 정본 약칭(venueShort, venues 단일 출처) — slug 억지 대문자화 아님", () => {
    // 픽스처 N 헬퍼는 venueShort=slug로 채운다 → shortName은 그 venueShort 값 그대로.
    const card = buildVenueCard("neurips", nodes, links)!;
    expect(card.shortName).toBe("neurips");
    // 정본 약칭이 slug와 다른 값이어도 그대로 반영(하드코딩 변환 없음).
    const cased = buildVenueCard("neurips", [
      { id: "a", title: "A", venueSlug: "neurips", venueShort: "NeurIPS", t: 2020, citationCount: 10, anchorId: "lm", anchorName: "NLP·LLM", anchorHue: "#5b8cff" },
    ] as any, [])!;
    expect(cased.shortName).toBe("NeurIPS");
  });
  it("대표작 = 피인용 top(citationCount 내림)", () => {
    const card = buildVenueCard("neurips", nodes, links)!;
    expect(card.topPapers[0].id).toBe("a");
  });
  it("오가는 출처: 순유입(받는)·순유출(주는) 집계 — 방향 비대칭 검증", () => {
    const card = buildVenueCard("neurips", nodes, links)!;
    // inflow: neurips를 인용하는 = iclr(x→a) 1 + 미게재(u→a) 1 → 출처 2개
    expect(card.inflow.length).toBe(2);
    expect(card.inflow.find((f) => f.slug === "iclr")!.n).toBe(1);
    expect(card.inflow.find((f) => f.slug === null)!.n).toBe(1);
    // outflow: neurips가 인용하는 = iclr(a→x) 1 → 출처 1개(방향 뒤바뀌면 이 수가 달라짐)
    expect(card.outflow.length).toBe(1);
    expect(card.outflow.find((f) => f.slug === "iclr")!.n).toBe(1);
    // 방향 swap 방지: inflow에는 미게재가 있지만 outflow에는 없다(비대칭)
    expect(card.outflow.find((f) => f.slug === null)).toBeUndefined();
  });
  it("논문 없는 출처는 null", () => {
    expect(buildVenueCard("nonexistent", nodes, links)).toBeNull();
  });
  it("loadShare: 이 출처가 받는 load 피인용 / 전체 load 간선 * 100, 소수 1자리(C)", () => {
    // links: x→a(load), u→a(load), a→x(load) — 총 3개 load 간선.
    // neurips 논문(a,b,c)이 target인 load 간선: x→a, u→a → 2개.
    // loadShare = 2/3*100 ≈ 66.7%
    const card = buildVenueCard("neurips", nodes, links)!;
    expect(card.loadShare).toBeCloseTo(66.7, 1);
  });
  it("loadShare: load 간선이 없으면 0", () => {
    const card = buildVenueCard("neurips", nodes, [
      { source: "x", target: "a", type: "cites", tier: "nominal" }, // load 아님
    ])!;
    expect(card.loadShare).toBe(0);
  });
  it("areaBreakdown — 이 출처 논문의 앵커 구성(편수 내림차순·anchorId 키잉)", () => {
    const nodes = [
      { id: "a", title: "A", venueSlug: "neurips", venueShort: "NeurIPS", t: 2020, citationCount: 10, anchorId: "lm", anchorName: "NLP·LLM", anchorHue: "#5b8cff" },
      { id: "b", title: "B", venueSlug: "neurips", venueShort: "NeurIPS", t: 2021, citationCount: 5, anchorId: "lm", anchorName: "NLP·LLM", anchorHue: "#5b8cff" },
      { id: "c", title: "C", venueSlug: "neurips", venueShort: "NeurIPS", t: 2022, citationCount: 3, anchorId: "vision", anchorName: "Vision", anchorHue: "#5ecb8a" },
    ];
    const card = buildVenueCard("neurips", nodes, []);
    expect(card).not.toBeNull();
    expect(card!.areaBreakdown).toEqual([
      { key: "lm", name: "NLP·LLM", hue: "#5b8cff", count: 2 },
      { key: "vision", name: "Vision", hue: "#5ecb8a", count: 1 },
    ]);
  });
  it("areaBreakdown — 잔여(anchorId null)는 RESIDUAL_ANCHOR 한 조각으로 접힌다", () => {
    const base = { venueSlug: "neurips", venueShort: "NeurIPS", citationCount: 1, anchorId: null, anchorName: null, anchorHue: RESIDUAL_ANCHOR.hue };
    const card = buildVenueCard("neurips", [{ id: "a", title: "A", t: 2020, ...base }, { id: "b", title: "B", t: 2021, ...base }], [])!;
    expect(card.areaBreakdown).toEqual([
      { key: RESIDUAL_ANCHOR.key, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue, count: 2 },
    ]);
  });
});
