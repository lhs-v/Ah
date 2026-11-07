/**
 * 별 겹침 풀기(2026-11-07 지도 겹침 진단) — 칸 폭 비례 · 끌림은 순서로 · π 넘는 칸의 클램프 · 각도 미세 완화 · 가장 가까운 별.
 */
import { describe, it, expect } from "vitest";
import { assignAngles, buildSectors, wrapPi, SECTOR_FLOOR_SHARE } from "@/graph/singularity";
import { relaxAngles, starClearance, starsNear, SPREAD_GAP, SPREAD_REF_ZOOM, type PolarStar } from "@/graph/star-spread";
import { LIGHT_CORE_MAX_PX, LIGHT_CORE_R } from "@/graph/fx-scale";

const deg = (x: number) => (x * 180) / Math.PI;
const rad = (x: number) => (x * Math.PI) / 180;

describe("buildSectors — 태스크가 많아도 칸 폭에 편수가 남는다", () => {
  const manyTasks = () => {
    // 2026-11-07 실측 꼴: 태스크 98개 · 27편 칸 하나 · 1편 칸 다수.
    const m = new Map<string, { areaName: string; count: number }>();
    m.set("big", { areaName: "A", count: 27 });
    for (let i = 0; i < 97; i++) m.set(`t${i}`, { areaName: i % 2 ? "A" : "B", count: i < 47 ? 5 : 1 });
    return m;
  };

  it("옛 규칙의 붕괴 재현 방지: 98개여도 27편 칸이 1편 칸보다 훨씬 넓다", () => {
    const { tasks } = buildSectors(["A", "B"], manyTasks());
    const big = tasks.get("big")!.span, small = tasks.get("t96")!.span;
    expect(big).toBeGreaterThan(small * 5);
    expect(new Set([...tasks.values()].map((s) => s.span.toFixed(6))).size).toBeGreaterThan(1);
  });

  it("칸 폭 합 + 갭 = 2π · 칸은 겹치지 않고 12시에서 시작", () => {
    const { tasks, areas } = buildSectors(["A", "B"], manyTasks());
    const sum = [...tasks.values()].reduce((s, t) => s + t.span, 0) + areas.size * rad(2);
    expect(sum).toBeCloseTo(Math.PI * 2, 9);
    const sorted = [...tasks.values()].sort((a, b) => a.start - b.start);
    expect(sorted[0].start).toBeCloseTo(-Math.PI / 2, 9);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i].start).toBeGreaterThanOrEqual(sorted[i - 1].start + sorted[i - 1].span - 1e-9);
  });

  it("바닥 폭: 태스크가 적으면 4° · 많으면 전체 바닥 합이 가용 각도의 정해진 몫으로 낮아진다", () => {
    const few = buildSectors(["A"], new Map([["a", { areaName: "A", count: 100 }], ["b", { areaName: "A", count: 0 }]]));
    expect(deg(few.tasks.get("b")!.span)).toBeCloseTo(4, 6);
    const many = new Map<string, { areaName: string; count: number }>();
    for (let i = 0; i < 200; i++) many.set(`t${i}`, { areaName: "A", count: 0 });
    many.set("t0", { areaName: "A", count: 10 });
    const r = buildSectors(["A"], many);
    const avail = Math.PI * 2 - rad(2);
    expect(r.tasks.get("t1")!.span).toBeCloseTo((avail * SECTOR_FLOOR_SHARE) / 200, 9);
  });
});

describe("assignAngles — 끌림은 칸 안의 순서로", () => {
  const sectors = () => buildSectors(["A"], new Map([["t", { areaName: "A", count: 21 }], ["u", { areaName: "A", count: 1 }]]));

  it("같은 부모를 인용한 별이 한 점으로 수축하지 않는다", () => {
    const { tasks } = sectors();
    const nodes = [{ id: "p", taskSlug: "u", year: 2015, title: "P" }];
    const parents = new Map<string, { id: string; grade: number }[]>();
    for (let i = 0; i < 20; i++) {
      nodes.push({ id: `c${String(i).padStart(2, "0")}`, taskSlug: "t", year: 2026, title: `C${i}` });
      parents.set(`c${String(i).padStart(2, "0")}`, [{ id: "p", grade: 3 }]);
    }
    const a = assignAngles(nodes, parents, tasks);
    const kids = nodes.filter((n) => n.taskSlug === "t").map((n) => a.get(n.id)!).sort((x, y) => x - y);
    const sec = tasks.get("t")!;
    let minGap = Infinity;
    for (let i = 1; i < kids.length; i++) minGap = Math.min(minGap, kids[i] - kids[i - 1]);
    expect(minGap).toBeGreaterThan((sec.span / kids.length) * 0.5);
    for (const k of kids) { expect(k).toBeGreaterThanOrEqual(sec.start - 1e-9); expect(k).toBeLessThanOrEqual(sec.start + sec.span + 1e-9); }
  });

  it("인용 끌림의 순서는 남는다: 부모 쪽 별이 부모 쪽에 선다", () => {
    const { tasks } = sectors();
    const sec = tasks.get("t")!;
    const nodes = [
      { id: "anchorLow", taskSlug: "t", year: 2010, title: "M" },
      { id: "x", taskSlug: "t", year: 2026, title: "Z" }, // 제목순으로는 맨 뒤
      { id: "y", taskSlug: "t", year: 2026, title: "N" },
      { id: "first", taskSlug: "t", year: 2010, title: "A" },
    ];
    const a = assignAngles(nodes, new Map([["x", [{ id: "first", grade: 3 }]]]), tasks);
    expect(a.get("x")!).toBeLessThan(a.get("y")!); // 맨 앞 별을 인용한 x가 끌려 와 y 앞에 선다
    expect(a.get("first")!).toBeLessThan(sec.start + sec.span);
  });

  it("π를 넘는 칸: 부모가 같은 칸에 있으면 칸 시작으로 쏠리지 않는다", () => {
    // 칸 하나가 180° 너머에 오게 앞에 큰 칸을 둔다.
    const { tasks } = buildSectors(["A"], new Map([["front", { areaName: "A", count: 300 }], ["back", { areaName: "A", count: 60 }]]));
    const back = tasks.get("back")!;
    expect(back.start).toBeGreaterThan(Math.PI * 0.9);
    expect(back.start + back.span).toBeGreaterThan(Math.PI);
    const nodes = [
      { id: "p", taskSlug: "back", year: 2015, title: "Z" }, // 칸 끝쪽
      { id: "a", taskSlug: "back", year: 2020, title: "A" },
      { id: "b", taskSlug: "back", year: 2020, title: "B" },
    ];
    const pulled = assignAngles(nodes, new Map([["a", [{ id: "p", grade: 3 }]], ["b", [{ id: "p", grade: 3 }]]]), tasks);
    const none = assignAngles(nodes, new Map(), tasks);
    // 부모(칸 끝) 쪽으로 끌렸으면 끌림 없을 때보다 뒤에 있다. 옛 클램프는 칸 시작으로 끌어 앞으로 갔다.
    expect(pulled.get("a")!).toBeGreaterThan(none.get("a")!);
    expect(pulled.get("b")!).toBeGreaterThan(none.get("b")!);
  });
});

describe("wrapPi", () => {
  it("[−π, π)로 접는다", () => {
    expect(wrapPi(0)).toBeCloseTo(0, 12);
    expect(wrapPi(Math.PI * 2 + 0.5)).toBeCloseTo(0.5, 12);
    expect(wrapPi(-Math.PI * 2 - 0.5)).toBeCloseTo(-0.5, 12);
    expect(wrapPi(Math.PI)).toBeCloseTo(-Math.PI, 12);
  });
});

describe("relaxAngles — 겹친 별만 각도로 민다", () => {
  const star = (id: string, angle: number, radius = 800, extra: Partial<PolarStar> = {}): PolarStar => ({ id, angle, radius, clear: 5, ...extra });
  const dist = (a: number, ra: number, b: number, rb: number) => Math.hypot(Math.cos(a) * ra - Math.cos(b) * rb, Math.sin(a) * ra - Math.sin(b) * rb);

  it("겹친 쌍은 최소 거리까지 벌어지고, 떨어진 별은 그대로다", () => {
    const stars = [star("a", 1), star("b", 1.001), star("far", 2)];
    const out = relaxAngles(stars, 6);
    expect(dist(out.get("a")!, 800, out.get("b")!, 800)).toBeGreaterThanOrEqual(16 - 0.05);
    expect(out.get("far")).toBe(2);
  });

  it("각도 순서가 뒤집히지 않는다 · 반지름이 달라 이미 떨어진 쌍은 안 민다", () => {
    const out = relaxAngles([star("a", 1), star("b", 1.002), star("c", 1.004)], 6);
    expect(out.get("a")!).toBeLessThan(out.get("b")!);
    expect(out.get("b")!).toBeLessThan(out.get("c")!);
    const apart = relaxAngles([star("a", 1, 500), star("b", 1, 600)], 6);
    expect(apart.get("a")).toBe(1);
    expect(apart.get("b")).toBe(1);
  });

  it("같은 각도여도 결정적이고 입력 순서와 무관하다", () => {
    const s = [star("a", 1), star("b", 1), star("c", 1)];
    const x = relaxAngles(s, 6), y = relaxAngles([...s].reverse(), 6);
    for (const id of ["a", "b", "c"]) expect(x.get(id)).toBe(y.get(id));
    expect(new Set([x.get("a"), x.get("b"), x.get("c")]).size).toBe(3);
  });

  it("칸을 벗어나지 않는다 — 꽉 차면 칸 안에서 멈춘다", () => {
    const sector = { start: 1, span: 0.001 };
    const out = relaxAngles([star("a", 1, 800, { sector }), star("b", 1.0005, 800, { sector }), star("c", 1.001, 800, { sector })], 6);
    for (const v of out.values()) { expect(v).toBeGreaterThanOrEqual(1 - 1e-12); expect(v).toBeLessThanOrEqual(1.001 + 1e-12); }
  });

  it("12시 이음매를 넘는 쌍도 가까운 쪽으로 민다", () => {
    const a = -Math.PI / 2 + 0.001, b = (3 * Math.PI) / 2 - 0.001; // 같은 12시 근처
    const out = relaxAngles([star("a", a), star("b", b)], 6);
    expect(dist(out.get("a")!, 800, out.get("b")!, 800)).toBeGreaterThanOrEqual(16 - 0.05);
    expect(out.get("a")!).toBeGreaterThan(a);
    expect(out.get("b")!).toBeLessThan(b);
  });

  it("코어 규칙은 지도와 같은 값 · 기본 틈", () => {
    expect(starClearance(7)).toBeCloseTo(7 * LIGHT_CORE_R, 9);
    expect(starClearance(30)).toBeCloseTo(LIGHT_CORE_MAX_PX / SPREAD_REF_ZOOM, 9);
    expect(SPREAD_GAP).toBeGreaterThan(0);
  });
});

describe("starsNear — 누른 자리에서 가까운 순", () => {
  it("닿는 거리 안의 별만 · 가까운 순 · 같으면 id 순", () => {
    const s = [
      { id: "big", x: 0, y: 0, reach: 30 },
      { id: "small", x: 10, y: 0, reach: 12 },
      { id: "far", x: 100, y: 0, reach: 12 },
      { id: "tie", x: 0, y: 10, reach: 12 },
    ];
    // 큰 별 원 안이지만 작은 별 중심을 누르면 작은 별이다(옛 방식은 나중에 칠한 별이 이겼다).
    expect(starsNear(s, 10, 0).map((x) => x.id)).toEqual(["small", "big"]);
    expect(starsNear(s, 5, 5).map((x) => x.id)).toEqual(["big", "small", "tie"]); // 셋 다 같은 거리 — id 순
    expect(starsNear(s, 500, 500)).toEqual([]);
  });
});
