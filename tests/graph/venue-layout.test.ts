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

  // ── v5: 별 x 소분산(세로 일직선 해소, 07-20) — 같은 해도 bin 중심 근처로 흩어지되 열은 안 겹침 ──
  it("같은 연도 논문 x는 bin 중심 근처로 소분산(세로 일직선 아님)되나 인접 해 열은 안 겹친다", () => {
    // t가 연+월로 흩어져도 bin(2024)으로 내려간 뒤, 별 x는 그 bin 중심 ± 소분산 반경에 퍼진다
    //   — v4의 "정확히 같은 x"(세로 일직선)를 대체. 면적은 여전히 bin 중심 열이라 spline은 매끈.
    const nodes = [
      n("a", "neurips", 2024.1), n("b", "neurips", 2024.5), n("c", "neurips", 2024.9),
      n("d", "neurips", 2023.3), n("e", "neurips", 2025.0),
    ];
    const lanes = buildVenueLanes(nodes);
    const width = 1000, timeMin = 2023, timeMax = 2025;
    const span = timeMax - timeMin;
    const pos = venueLayout(nodes, lanes, { timeMin, timeMax, width, height: 600 });
    // 같은 해(2024) 세 논문이 정확히 같은 x가 아니다(소분산 = 세로 일직선 해소).
    const xa = pos.get("a")!.x, xb = pos.get("b")!.x, xc = pos.get("c")!.x;
    expect(new Set([xa, xb, xc]).size).toBeGreaterThan(1);
    // 그러나 셋 다 2024 bin 중심 ± 소분산 반경(binStep*0.34) 안 — 열 밖으로 튀지 않음.
    const binStepX = (1 / span) * 0.92 * width;
    const center2024 = (((2024 - timeMin) / span) * 0.92 + 0.04) * width - width / 2;
    for (const x of [xa, xb, xc]) expect(Math.abs(x - center2024)).toBeLessThanOrEqual(binStepX * 0.34 + 1e-6);
    // 다른 해는 여전히 열 단조(2023 < 2024 < 2025) — 소분산 반경이 열 간격을 침범 안 함.
    expect(pos.get("d")!.x).toBeLessThan(Math.min(xa, xb, xc));
    expect(Math.max(xa, xb, xc)).toBeLessThan(pos.get("e")!.x);
  });

  it("모든 별의 y가 자기 레인·그 bin 면적 세그먼트 [yTop,yBot] 안(면적 밖 이탈 0)", () => {
    // venueGeom(graph3-client)와 동일 산식으로 각 레인의 bin 세그먼트를 재현해, 별 y가 그 대역 안인지 검증.
    //   여러 해·여러 레인·연속 t(월 흩어짐)·편수 편차를 섞어 jitter 클램프까지 검사.
    const mk = (ids: string[], slug: string | null, t: number) => ids.map((id) => n(id, slug, t));
    const nodes = [
      ...mk(["p1", "p2", "p3", "p4", "p5"], "neurips", 2020.2),
      ...mk(["p6"], "neurips", 2024.7),
      ...mk(["q1", "q2"], "icml", 2020.9),
      ...mk(["q3", "q4", "q5"], "icml", 2024.1),
      ...mk(["u1", "u2", "u3"], null, 2020.4),
      ...mk(["u4"], null, 2024.5),
    ];
    const lanes = buildVenueLanes(nodes);
    const width = 1600, height = 1000, timeMin = 2020, timeMax = 2024;
    const pos = venueLayout(nodes, lanes, { timeMin, timeMax, width, height });

    // ── venueGeom 산식 재현(문자 그대로 일치 확인용) ──
    const span = Math.max(1e-9, timeMax - timeMin);
    const laneKey = (l: (typeof lanes)[number]) => (l.kind === "named" ? `named:${l.slug}` : l.kind);
    const binOf = (t: number | null) => (t == null ? Number.NEGATIVE_INFINITY : Math.floor(t));
    const nodeT = new Map(nodes.map((nd) => [nd.id, nd.t]));
    const laneBinCount = new Map<string, Map<number, number>>();
    const binTotal = new Map<number, number>();
    for (const lane of lanes) {
      const key = laneKey(lane);
      const byBin = new Map<number, number>();
      for (const id of lane.ids) {
        const b = binOf(nodeT.get(id) ?? null);
        byBin.set(b, (byBin.get(b) ?? 0) + 1);
        binTotal.set(b, (binTotal.get(b) ?? 0) + 1);
      }
      laneBinCount.set(key, byBin);
    }
    let maxTotal = 0;
    for (const c of binTotal.values()) if (c > maxTotal) maxTotal = c;
    const perPaper = height / Math.max(1, maxTotal);
    const laneKeyOf = new Map<string, string>();
    for (const lane of lanes) for (const id of lane.ids) laneKeyOf.set(id, laneKey(lane));

    for (const nd of nodes) {
      const p = pos.get(nd.id)!;
      const key = laneKeyOf.get(nd.id)!;
      const b = binOf(nd.t);
      const total = binTotal.get(b) ?? 0;
      const binTop = -(total * perPaper) / 2;
      let above = 0;
      for (const lane of lanes) {
        const uk = laneKey(lane);
        if (uk === key) break;
        above += laneBinCount.get(uk)?.get(b) ?? 0;
      }
      const cnt = laneBinCount.get(key)?.get(b) ?? 0;
      const yTop = binTop + above * perPaper;
      const yBot = yTop + cnt * perPaper;
      // 별 y가 자기 레인·그 bin 면적 세그먼트 안(부동소수 여유 1e-6).
      expect(p.y).toBeGreaterThanOrEqual(yTop - 1e-6);
      expect(p.y).toBeLessThanOrEqual(yBot + 1e-6);
    }
  });

  it("빈 입력·빈 레인은 빈 Map", () => {
    expect(venueLayout([], [], { timeMin: 2020, timeMax: 2021, width: 1000, height: 600 }).size).toBe(0);
    const nodes = [n("a", "neurips", 2020)];
    expect(venueLayout(nodes, [], { timeMin: 2020, timeMax: 2021, width: 1000, height: 600 }).size).toBe(0);
  });

  // ── v6: 면적(venueGeom) 밴드 겹침 0 회귀(07-20) — 인접 레인 경계 공유·raw 경계 ──
  // v5는 밴드를 ±pad 대칭 확대해 경계 공유 레인이 2*pad 겹쳤다(사용자 "스트림끼리 겹침"). v6는 raw 경계.
  // venueGeom(graph3-client)은 순수 함수가 아니라 여기서 그 raw 밴드 산식을 재현해 겹침 0을 단언한다
  //   (같은 bin에서 위 레인 yBot == 아래 레인 yTop, 즉 상호 침투 없음).
  it("같은 bin에서 인접 레인 면적 밴드가 겹치지 않는다(경계 공유·raw)", () => {
    const nodes = [
      ...["a1", "a2", "a3", "a4"].map((id) => n(id, "neurips", 2024)),
      ...["b1", "b2", "b3"].map((id) => n(id, "icml", 2024)),
      ...["c1", "c2"].map((id) => n(id, "cvpr", 2024)), // minor(1~2편이 아니라 2편 → minor 레인)
      ...["u1", "u2", "u3"].map((id) => n(id, null, 2024)),
    ];
    const lanes = buildVenueLanes(nodes);
    const height = 1000, perPaperBin = 2024;
    // venueGeom raw 밴드 산식 재현: yTop = binTop + above*perPaper, yBot = yTop + cnt*perPaper.
    const laneKey = (l: (typeof lanes)[number]) => (l.kind === "named" ? `named:${l.slug}` : l.kind);
    const laneBinCount = new Map<string, number>();
    let total = 0;
    for (const lane of lanes) { laneBinCount.set(laneKey(lane), lane.ids.length); total += lane.ids.length; }
    const perPaper = height / Math.max(1, total); // 유일 bin(2024)이라 maxTotal = total
    const binTop = -(total * perPaper) / 2;
    // lanes 순서대로 밴드 [yTop, yBot] 산정.
    let above = 0;
    const bands: { key: string; yTop: number; yBot: number }[] = [];
    for (const lane of lanes) {
      const cnt = laneBinCount.get(laneKey(lane)) ?? 0;
      const yTop = binTop + above * perPaper;
      const yBot = yTop + cnt * perPaper;
      bands.push({ key: laneKey(lane), yTop, yBot });
      above += cnt;
    }
    // 인접 밴드: 아래 밴드 yTop >= 위 밴드 yBot(겹침 0). raw면 정확히 == (경계 공유).
    for (let i = 1; i < bands.length; i++) {
      expect(bands[i].yTop).toBeGreaterThanOrEqual(bands[i - 1].yBot - 1e-6);
      expect(bands[i].yTop).toBeCloseTo(bands[i - 1].yBot, 6); // 정확히 공유(간격도 겹침도 없음)
    }
    // 전 별이 자기 밴드 안(면적 밖 이탈 0) — v6 슬롯 클램프 검증.
    const pos = venueLayout(nodes, lanes, { timeMin: perPaperBin, timeMax: perPaperBin, width: 1000, height });
    const bandOf = new Map(bands.map((b) => [b.key, b] as const));
    const laneKeyOf = new Map<string, string>();
    for (const lane of lanes) for (const id of lane.ids) laneKeyOf.set(id, laneKey(lane));
    for (const nd of nodes) {
      const p = pos.get(nd.id)!;
      const band = bandOf.get(laneKeyOf.get(nd.id)!)!;
      expect(p.y).toBeGreaterThanOrEqual(band.yTop - 1e-6);
      expect(p.y).toBeLessThanOrEqual(band.yBot + 1e-6);
    }
  });
});
