import { describe, it, expect } from "vitest";
import { venueLayout } from "@/graph/singularity";
import { buildVenueLanes } from "@/graph/venue-lanes";

type N = { id: string; venueSlug: string | null; venueShort: string | null; t: number | null };
const n = (id: string, slug: string | null, t: number | null): N => ({ id, venueSlug: slug, venueShort: slug, t });

describe("venueLayout", () => {
  it("모든 논문에 좌표를 준다(폴백 미진입 보장)", () => {
    const nodes = [n("a", "neurips", 2020), n("b", "neurips", 2021), n("c", "neurips", 2022), n("d", null, 2023)];
    const lanes = buildVenueLanes(nodes);
    const pos = venueLayout(nodes, lanes, { timeMin: 2020, timeMax: 2023, width: 1000, height: 600 });
    for (const nd of nodes) expect(pos.has(nd.id)).toBe(true);
  });
  it("x는 시간에 단조 증가(과거 왼쪽·최신 오른쪽)", () => {
    const nodes = [n("old", "neurips", 2015), n("mid", "neurips", 2020), n("new", "neurips", 2025)];
    const all = [...nodes, n("p2", "neurips", 2016)];
    const lanes = buildVenueLanes(all);
    const pos = venueLayout(all, lanes, { timeMin: 2015, timeMax: 2025, width: 1000, height: 600 });
    expect(pos.get("old")!.x).toBeLessThan(pos.get("mid")!.x);
    expect(pos.get("mid")!.x).toBeLessThan(pos.get("new")!.x);
  });
  it("t 없는 논문은 왼쪽 미상 존(timeMin보다 왼쪽)", () => {
    const nodes = [n("dated", "neurips", 2020), n("p2", "neurips", 2021), n("p3", "neurips", 2022), n("undated", "neurips", null)];
    const lanes = buildVenueLanes(nodes);
    const pos = venueLayout(nodes, lanes, { timeMin: 2020, timeMax: 2022, width: 1000, height: 600 });
    expect(pos.get("undated")!.x).toBeLessThan(pos.get("dated")!.x);
  });
  it("전 논문 동일 시점도 0 나눗셈 없이 유한 좌표", () => {
    const nodes = [n("a", "neurips", 2020), n("b", "neurips", 2020), n("c", "neurips", 2020)];
    const lanes = buildVenueLanes(nodes);
    const pos = venueLayout(nodes, lanes, { timeMin: 2020, timeMax: 2020, width: 1000, height: 600 });
    for (const nd of nodes) { const p = pos.get(nd.id)!; expect(Number.isFinite(p.x)).toBe(true); expect(Number.isFinite(p.y)).toBe(true); }
  });
  it("미게재 레인 논문은 y가 가장 아래(neurips 레인 최대보다 크다)", () => {
    const nodes = [n("np", "neurips", 2020), n("np2", "neurips", 2021), n("np3", "neurips", 2022), n("u", null, 2023)];
    const lanes = buildVenueLanes(nodes);
    const pos = venueLayout(nodes, lanes, { timeMin: 2020, timeMax: 2023, width: 1000, height: 600 });
    const npMax = Math.max(pos.get("np")!.y, pos.get("np2")!.y, pos.get("np3")!.y);
    expect(pos.get("u")!.y).toBeGreaterThan(npMax);
  });
});
