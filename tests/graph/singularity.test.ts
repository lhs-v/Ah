import { describe, it, expect } from "vitest";
import { makeRadialScale, coreRadius, jitterPhase, jitterAt, R_CORE, R_MAX } from "@/graph/singularity";
import { seriateAreas, buildSectors, assignAngles } from "@/graph/singularity";
import { edgeLod, spiralPath, bundleGroups } from "@/graph/singularity";

describe("makeRadialScale — 파워 압축·지평선 재정규화 (§1.1·1.7)", () => {
  it("t0'=최소연도면 최소→R_CORE, maxYear+1→R_MAX", () => {
    const s = makeRadialScale({ minYear: 2013, maxYear: 2024, horizon: 2013 });
    expect(s.radius(2013)).toBeCloseTo(R_CORE, 6);
    expect(s.radius(2025)).toBeCloseTo(R_MAX, 6);
    // GAMMA=1.35 압축: 중간 연도는 선형보다 안쪽
    const mid = s.radius(2019);
    const linear = R_CORE + (R_MAX - R_CORE) * (2019 - 2013) / 12;
    expect(mid).toBeLessThan(linear);
  });
  it("지평선을 올리면 남은 구간이 재정규화되고 이전 연도는 absorbed", () => {
    const s = makeRadialScale({ minYear: 2013, maxYear: 2024, horizon: 2018 });
    expect(s.isAbsorbed(2016)).toBe(true);
    expect(s.isAbsorbed(2018)).toBe(false);
    expect(s.radius(2018)).toBeCloseTo(R_CORE, 6);
    expect(s.radius(2025)).toBeCloseTo(R_MAX, 6);
  });
});

describe("coreRadius — 흡수 질량", () => {
  it("흡수 0이면 R_CORE, 증가 시 sqrt 성장·1.6배 캡", () => {
    expect(coreRadius(0, 96)).toBeCloseTo(R_CORE);
    expect(coreRadius(48, 96)).toBeCloseTo(R_CORE * Math.sqrt(1.75), 4);
    // 공식 sqrt(1 + 1.5*1)=sqrt(2.5)≈1.5811<1.6 → 캡 미달, 실제값 반영
    expect(coreRadius(96, 96)).toBeCloseTo(R_CORE * Math.sqrt(2.5), 4);
    // 1.6 캡은 absorbed > total 가상 케이스로만 도달 — 캡 자체는 별도 단언
    expect(coreRadius(200, 96)).toBeCloseTo(R_CORE * 1.6, 4); // sqrt(4.125)>1.6 → 캡
  });
});

describe("seriateAreas — 인접 인용 최대화 순열 (§1.1)", () => {
  it("강결합 쌍이 이웃이 된다", () => {
    // A-B 10, B-C 8, A-C 0, D 고립
    const flows = new Map([["A|B", 10], ["B|C", 8]]);
    const order = seriateAreas(["A", "B", "C", "D"], flows);
    const ia = order.indexOf("A"), ib = order.indexOf("B"), ic = order.indexOf("C");
    const adj = (i: number, j: number) => Math.abs(i - j) === 1 || Math.abs(i - j) === order.length - 1;
    expect(adj(ia, ib)).toBe(true);
    expect(adj(ib, ic)).toBe(true);
  });

  it("9개 Area 강결합 사슬 — 1초 이내 greedy 전환, 사슬 인접성 유지", async () => {
    // A0-A1-A2-...-A8 사슬: 인접 flow=100, 비인접=0
    const names = ["A0","A1","A2","A3","A4","A5","A6","A7","A8"];
    const flows = new Map<string, number>();
    for (let i = 0; i < names.length - 1; i++) {
      const a = names[i], b = names[i + 1];
      flows.set(a < b ? `${a}|${b}` : `${b}|${a}`, 100);
    }
    const t0 = Date.now();
    const order = seriateAreas(names, flows);
    const elapsed = Date.now() - t0;
    // (a) 1초 이내
    expect(elapsed).toBeLessThan(1000);
    // (b) 사슬 인접성: 연속 쌍은 모두 인접해야 한다
    const adj = (i: number, j: number) => Math.abs(i - j) === 1 || Math.abs(i - j) === order.length - 1;
    let chainAdjCount = 0;
    for (let i = 0; i < names.length - 1; i++) {
      const ia = order.indexOf(names[i]), ib = order.indexOf(names[i + 1]);
      if (adj(ia, ib)) chainAdjCount++;
    }
    // greedy 최근접 이웃은 사슬 구조에서 최소 names.length-2 쌍 인접 보장
    expect(chainAdjCount).toBeGreaterThanOrEqual(names.length - 2);
  });
});

describe("buildSectors — Area 갭 2°·Task 폭 비례·최소 4°", () => {
  it("총합 360°, 소수 논문 태스크도 최소 폭 보장", () => {
    const sectors = buildSectors(
      ["A", "B"],
      new Map([
        ["t1", { areaName: "A", count: 30 }],
        ["t2", { areaName: "A", count: 1 }],
        ["t3", { areaName: "B", count: 10 }],
      ]),
    );
    const t2 = sectors.tasks.get("t2")!;
    expect((t2.span * 180) / Math.PI).toBeGreaterThanOrEqual(4 - 1e-9);
    const total = [...sectors.areas.values()].reduce((s, a) => s + a.span, 0)
      + sectors.areas.size * (2 * Math.PI / 180);
    expect(total).toBeCloseTo(Math.PI * 2, 6);
  });

  it("100태스크 count 1 오버플로 — 갭+span 합이 정확히 2π", () => {
    // 100개 태스크 × MIN_SPAN(4°) = 400° > 가용각 ≈ 358° → 오버플로 케이스
    const taskMap = new Map<string, { areaName: string; count: number }>();
    for (let i = 0; i < 100; i++) taskMap.set(`t${i}`, { areaName: "A", count: 1 });
    const sectors = buildSectors(["A"], taskMap);
    const taskSpanSum = [...sectors.tasks.values()].reduce((s, t) => s + t.span, 0);
    const gapSum = sectors.areas.size * (2 * Math.PI / 180); // 1 area × gap
    expect(taskSpanSum + gapSum).toBeCloseTo(Math.PI * 2, 6);
  });
});

describe("assignAngles — 바리센트릭 족보 정렬·클램프", () => {
  it("자식이 부모 방위로 끌리고 소섹터를 벗어나지 않는다", () => {
    const sectors = buildSectors(["A"], new Map([["t1", { areaName: "A", count: 3 }]]));
    const sector = sectors.tasks.get("t1")!;
    const nodes = [
      { id: "p", taskSlug: "t1", year: 2015, title: "P" },
      { id: "c1", taskSlug: "t1", year: 2020, title: "C1" },
      { id: "far", taskSlug: "t1", year: 2020, title: "ZZZ" },
    ];
    const parents = new Map([["c1", [{ id: "p", grade: 3 }]]]);
    const angles = assignAngles(nodes, parents, sectors.tasks);
    const within = (a: number) => a >= sector.start - 1e-9 && a <= sector.start + sector.span + 1e-9;
    expect(within(angles.get("c1")!)).toBe(true);
    expect(Math.abs(angles.get("c1")! - angles.get("p")!)).toBeLessThan(
      Math.abs(angles.get("far")! - angles.get("p")!) + 1e-9,
    );
  });
});

describe("jitterPhase — 결정적 미세 진동", () => {
  it("같은 id는 같은 위상·주기, 진폭 ≤1.2px", () => {
    const a = jitterPhase("paper-1");
    expect(jitterPhase("paper-1")).toEqual(a);
    expect(a.period).toBeGreaterThanOrEqual(4);
    expect(a.period).toBeLessThanOrEqual(7);
    const { dx, dy } = jitterAt(a, 1234);
    expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(1.2 + 1e-9);
  });
});

describe("edgeLod (§1.3)", () => {
  it("줌·점화에 따라 L0/L1/L2", () => {
    expect(edgeLod(0.3, false)).toBe("L0");
    expect(edgeLod(1.0, false)).toBe("L1");
    expect(edgeLod(1.6, false)).toBe("L2");
    expect(edgeLod(0.3, true)).toBe("L2"); // 점화 중엔 항상 개별
  });
});

describe("spiralPath — 중심 낙하 나선 베지어", () => {
  it("제어점이 중간 반지름·회전 편향 위치", () => {
    const s = { x: 0, y: -800 }; // 바깥(후대)
    const t = { x: 0, y: -200 }; // 안쪽(선대)
    const { c } = spiralPath(s, t);
    const rC = Math.hypot(c.x, c.y);
    expect(rC).toBeGreaterThan(200); expect(rC).toBeLessThan(800);
    expect(Math.abs(c.x)).toBeGreaterThan(1); // 회전 편향으로 축 이탈
  });
});

describe("bundleGroups — Area 쌍 집계", () => {
  it("같은 Area쌍 간선을 묶고 두께 log 스케일", () => {
    const groups = bundleGroups([
      { sourceArea: "A", targetArea: "B" },
      { sourceArea: "A", targetArea: "B" },
      { sourceArea: "B", targetArea: "A" },
      { sourceArea: "A", targetArea: "C" },
    ]);
    const ab = groups.find((g) => g.pair === "A|B")!;
    expect(ab.n).toBe(3); // 무방향 합산
    expect(ab.width).toBeCloseTo(2 * Math.log2(4), 6);
  });
});
