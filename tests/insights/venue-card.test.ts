import { describe, it, expect } from "vitest";
import { buildVenueCard } from "@/insights/venue-card";

type N = { id: string; title: string; venueSlug: string | null; venueShort: string | null; t: number | null; citationCount: number | null };
type L = { source: string; target: string; type: string; tier?: string };
const N = (id: string, slug: string | null, t: number, cc: number): N => ({ id, title: id.toUpperCase(), venueSlug: slug, venueShort: slug, t, citationCount: cc });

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
  it("대표작 = 피인용 top(citationCount 내림)", () => {
    const card = buildVenueCard("neurips", nodes, links)!;
    expect(card.topPapers[0].id).toBe("a");
  });
  it("오가는 출처: 순유입(받는)·순유출(주는) 집계", () => {
    const card = buildVenueCard("neurips", nodes, links)!;
    expect(card.inflow.find((f) => f.slug === "iclr")!.n).toBe(1);
    expect(card.inflow.find((f) => f.slug === null)!.n).toBe(1);
    expect(card.outflow.find((f) => f.slug === "iclr")!.n).toBe(1);
  });
  it("논문 없는 출처는 null", () => {
    expect(buildVenueCard("nonexistent", nodes, links)).toBeNull();
  });
});
