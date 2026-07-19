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

  // ── 스트림그래프 특성(§레인 두께 B형, 07-19) ──
  it("편수 많은 시점에서 레인이 더 두껍다(밀집 bin y범위 > 희소 bin y범위)", () => {
    // 같은 neurips 레인: 2020에 6편(밀집), 2024에 1편(희소). 다른 레인 없이 두께 대비만 검증.
    const dense = ["d1", "d2", "d3", "d4", "d5", "d6"].map((id) => n(id, "neurips", 2020));
    const sparse = [n("s1", "neurips", 2024)];
    const nodes = [...dense, ...sparse];
    const lanes = buildVenueLanes(nodes);
    const pos = venueLayout(nodes, lanes, { timeMin: 2020, timeMax: 2024, width: 1000, height: 600 });
    const denseYs = dense.map((nd) => pos.get(nd.id)!.y);
    const denseRange = Math.max(...denseYs) - Math.min(...denseYs);
    // 밀집 bin(6편)의 세로 범위가 실질적으로 존재(두께 확보). 희소 bin(1편)은 사실상 점.
    expect(denseRange).toBeGreaterThan(0);
    // 밀집 bin의 두께가 한 편 슬롯(perPaper)보다 훨씬 큼 — 편수 비례 두께 확인.
    // perPaper = height/Σ(레인 최대 bin) = 600/6 = 100. 6편은 ≈5*100 범위를 차지해야.
    expect(denseRange).toBeGreaterThan(200);
  });

  it("같은 레인에서 밀집 시점 두께 > 희소 시점 두께(스트림 부풀림)", () => {
    // neurips: 2020에 4편, 2021에 4편 → 두 밀집 bin. minor 없음. 두 bin이 대칭 두께여야(대역 재사용).
    // 미게재: 2020에 1편(희소), 2024에 5편(밀집) → 미게재 레인이 우측에서 부풀어야.
    const nrp = ["a1", "a2", "a3"].map((id) => n(id, "neurips", 2020));
    const upSparse = [n("u0", null, 2020)];
    const upDense = ["u1", "u2", "u3", "u4", "u5"].map((id) => n(id, null, 2024));
    const nodes = [...nrp, ...upSparse, ...upDense];
    const lanes = buildVenueLanes(nodes);
    const pos = venueLayout(nodes, lanes, { timeMin: 2020, timeMax: 2024, width: 1000, height: 600 });
    // 미게재 밀집 bin(2024, 5편)의 y범위
    const denseYs = upDense.map((nd) => pos.get(nd.id)!.y);
    const denseRange = Math.max(...denseYs) - Math.min(...denseYs);
    // 미게재 희소 bin(2020, 1편)은 단일 점 — 두께 0에 수렴(소분산만).
    // 밀집 bin이 희소 bin보다 훨씬 두꺼워야(스트림 부풀림 = 출판 문화 이동).
    expect(denseRange).toBeGreaterThan(100);
    // 미게재 밀집 bin은 여전히 neurips 레인 아래(맨 아래 고정 불변).
    const nrpMax = Math.max(...nrp.map((nd) => pos.get(nd.id)!.y));
    expect(Math.min(...denseYs)).toBeGreaterThan(nrpMax);
  });

  it("결정적 — 같은 입력은 항상 같은 좌표", () => {
    const nodes = [n("a", "neurips", 2020), n("b", "neurips", 2020), n("c", null, 2021)];
    const lanes = buildVenueLanes(nodes);
    const opts = { timeMin: 2020, timeMax: 2021, width: 1000, height: 600 };
    const p1 = venueLayout(nodes, lanes, opts);
    const p2 = venueLayout(nodes, lanes, opts);
    for (const nd of nodes) {
      expect(p1.get(nd.id)!.x).toBe(p2.get(nd.id)!.x);
      expect(p1.get(nd.id)!.y).toBe(p2.get(nd.id)!.y);
    }
  });
});
