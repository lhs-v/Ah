import { describe, it, expect } from "vitest";
import { venueLayout } from "@/graph/singularity";
import { buildVenueLanes } from "@/graph/venue-lanes";

type N = { id: string; venueSlug: string | null; venueShort: string | null; t: number | null };
const n = (id: string, slug: string | null, t: number | null): N => ({ id, venueSlug: slug, venueShort: slug, t });

describe("venueLayout (v2 — 진짜 스트림 + 원점 중심)", () => {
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
    const nodes = [n("np", "neurips", 2020), n("np2", "neurips", 2021), n("np3", "neurips", 2022), n("u", null, 2020)];
    const lanes = buildVenueLanes(nodes);
    const pos = venueLayout(nodes, lanes, { timeMin: 2020, timeMax: 2022, width: 1000, height: 600 });
    // 같은 bin(2020)의 neurips(np) 위에 미게재(u)가 와야 (맨 아래 레인 고정). 다른 bin 비교는 스트림 특성상
    // 두께가 달라 y가 겹칠 수 있으므로 같은 bin에서 검증.
    expect(pos.get("u")!.y).toBeGreaterThan(pos.get("np")!.y);
  });

  // ── v2: 좌표 원점 중심(R2) ──
  it("좌표가 원점 중심 — x에 음수·양수 다 존재하고 평균이 대략 0 근처", () => {
    // 여러 해에 걸친 논문. x는 -width/2 ~ +width/2 범위로 중심 정렬돼야.
    const nodes = [
      n("a", "neurips", 2016), n("b", "neurips", 2018), n("c", "neurips", 2020),
      n("d", "neurips", 2022), n("e", "neurips", 2024),
    ];
    const lanes = buildVenueLanes(nodes);
    const width = 1000, height = 600;
    const pos = venueLayout(nodes, lanes, { timeMin: 2016, timeMax: 2024, width, height });
    const xs = nodes.map((nd) => pos.get(nd.id)!.x);
    expect(Math.min(...xs)).toBeLessThan(0); // 음수 존재
    expect(Math.max(...xs)).toBeGreaterThan(0); // 양수 존재
    // x 범위가 원점 중심(대략 -width/2 ~ +width/2)
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(-width / 2 - 1);
    expect(Math.max(...xs)).toBeLessThanOrEqual(width / 2 + 1);
  });

  it("y도 원점 중심 — 논문 y 평균이 0 근처(±height/4 이내)", () => {
    // 단일 레인 여러 편: 각 bin이 세로 중심 정렬되므로 전체 y 평균이 0 근처.
    const nodes = [
      n("a", "neurips", 2020), n("b", "neurips", 2020), n("c", "neurips", 2020),
      n("d", "neurips", 2021), n("e", "neurips", 2021), n("f", "neurips", 2021),
    ];
    const lanes = buildVenueLanes(nodes);
    const height = 600;
    const pos = venueLayout(nodes, lanes, { timeMin: 2020, timeMax: 2021, width: 1000, height });
    const ys = nodes.map((nd) => pos.get(nd.id)!.y);
    const mean = ys.reduce((s, v) => s + v, 0) / ys.length;
    expect(Math.abs(mean)).toBeLessThan(height / 4);
  });

  // ── v2: 빈 공간 0 = 경계 공유(R1) ──
  it("같은 bin에서 인접 레인이 딱 붙는다(고정 대역 빈 공간 없음)", () => {
    // 2024 bin: neurips 3편 + 미게재 3편. 위 레인(neurips) 최하단 논문과 아래 레인(미게재) 최상단 논문
    // 간격이 한 편 두께(perPaper) 근처여야 — 고정 대역처럼 크게 뜨면 안 됨.
    const nrp = ["a1", "a2", "a3"].map((id) => n(id, "neurips", 2024));
    const up = ["u1", "u2", "u3"].map((id) => n(id, null, 2024));
    const nodes = [...nrp, ...up];
    const lanes = buildVenueLanes(nodes);
    const height = 600;
    const pos = venueLayout(nodes, lanes, { timeMin: 2024, timeMax: 2024, width: 1000, height });
    const nrpBottom = Math.max(...nrp.map((nd) => pos.get(nd.id)!.y)); // 위 레인 최하단
    const upTop = Math.min(...up.map((nd) => pos.get(nd.id)!.y)); // 아래 레인 최상단
    // 이 bin 총 6편 = 유일 bin이므로 perPaper ≈ height/6 = 100.
    const perPaper = height / 6;
    // 경계 공유: 간격이 한 편 두께의 2배(슬롯+지터 여유) 이내 — 고정 대역(수백 px)처럼 안 뜸.
    expect(upTop - nrpBottom).toBeGreaterThan(0); // 미게재가 아래
    expect(upTop - nrpBottom).toBeLessThan(perPaper * 2);
  });

  it("편수 적은 해에 레인 사이가 크게 안 뜬다(대역 예약 없음)", () => {
    // 2020: neurips 5편 + 미게재 5편(밀집). 2024: neurips 1편 + 미게재 1편(희소).
    // 희소 해(2024)에도 두 레인 논문 y 간격이 밀집 해 총 두께보다 훨씬 작아야(대역 안 예약).
    const dense = [
      ...["a1", "a2", "a3", "a4", "a5"].map((id) => n(id, "neurips", 2020)),
      ...["b1", "b2", "b3", "b4", "b5"].map((id) => n(id, null, 2020)),
    ];
    const sparse = [n("s_nrp", "neurips", 2024), n("s_up", null, 2024)];
    const nodes = [...dense, sparse[0], sparse[1]];
    const lanes = buildVenueLanes(nodes);
    const height = 600;
    const pos = venueLayout(nodes, lanes, { timeMin: 2020, timeMax: 2024, width: 1000, height });
    // 밀집 bin 총 두께(2020, 10편) = 대략 height 전량.
    const denseYs = dense.map((nd) => pos.get(nd.id)!.y);
    const denseSpan = Math.max(...denseYs) - Math.min(...denseYs);
    // 희소 bin(2024, 2편) 두 레인 간격.
    const sparseGap = Math.abs(pos.get("s_up")!.y - pos.get("s_nrp")!.y);
    // 희소 해 간격이 밀집 해 두께의 절반보다 작음 — 대역을 예약했다면 희소 해도 크게 떴을 것.
    expect(sparseGap).toBeLessThan(denseSpan / 2);
  });

  // ── v2: 스트림 두께 대비(R1) ──
  it("편수 많은 시점 레인이 더 두껍다(밀집 bin y범위 > 희소 bin y범위)", () => {
    // neurips 레인: 2020에 6편(밀집), 2024에 1편(희소).
    const dense = ["d1", "d2", "d3", "d4", "d5", "d6"].map((id) => n(id, "neurips", 2020));
    const sparse = [n("s1", "neurips", 2024)];
    const nodes = [...dense, ...sparse];
    const lanes = buildVenueLanes(nodes);
    const pos = venueLayout(nodes, lanes, { timeMin: 2020, timeMax: 2024, width: 1000, height: 600 });
    const denseYs = dense.map((nd) => pos.get(nd.id)!.y);
    const denseRange = Math.max(...denseYs) - Math.min(...denseYs);
    // 밀집 bin(6편)의 세로 범위가 실질적으로 존재(두께 확보).
    expect(denseRange).toBeGreaterThan(0);
    // 밀집 bin이 유일 최대(6편) → perPaper = height/6 = 100. 6편은 ≈5*100 세로 범위.
    expect(denseRange).toBeGreaterThan(200);
  });

  it("밀집 시점 두께 > 희소 시점 두께(스트림 부풀림 = 출판 문화 이동)", () => {
    // 미게재: 2020에 1편(희소), 2024에 5편(밀집). neurips 2020 3편(고정 상단 레인).
    const nrp = ["a1", "a2", "a3"].map((id) => n(id, "neurips", 2020));
    const upSparse = [n("u0", null, 2020)];
    const upDense = ["u1", "u2", "u3", "u4", "u5"].map((id) => n(id, null, 2024));
    const nodes = [...nrp, ...upSparse, ...upDense];
    const lanes = buildVenueLanes(nodes);
    const pos = venueLayout(nodes, lanes, { timeMin: 2020, timeMax: 2024, width: 1000, height: 600 });
    // 미게재 밀집 bin(2024, 5편) y범위
    const denseYs = upDense.map((nd) => pos.get(nd.id)!.y);
    const denseRange = Math.max(...denseYs) - Math.min(...denseYs);
    // 밀집 bin이 두꺼워야.
    expect(denseRange).toBeGreaterThan(100);
    // 같은 bin(2020)에서 미게재(u0)는 neurips(nrp) 아래(맨 아래 레인 고정).
    const nrpMax2020 = Math.max(...nrp.map((nd) => pos.get(nd.id)!.y));
    expect(pos.get("u0")!.y).toBeGreaterThan(nrpMax2020);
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

  it("빈 입력·빈 레인은 빈 Map", () => {
    expect(venueLayout([], [], { timeMin: 2020, timeMax: 2021, width: 1000, height: 600 }).size).toBe(0);
    const nodes = [n("a", "neurips", 2020)];
    expect(venueLayout(nodes, [], { timeMin: 2020, timeMax: 2021, width: 1000, height: 600 }).size).toBe(0);
  });
});
