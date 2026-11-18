/**
 * 출처 은하수(src/graph/venue-sky.ts — 지도 UX 스펙 §13 · 출처 스펙 v8, 2026-11-18 사용자 결정 안 ①·②).
 *   시간 자(별빛 띠와 같은 stripTimeScale — 별이 몰린 달을 넓힌다) · 물줄기(해마다 편수 쌓기, 경계 공유) · 성간 가스(게재 전 — 물줄기를 밀지 않는다,
 *   하늘의 앵커 순서 층) · 빛줄기(arXiv 뒤 해를 넘겨 실린 논문 — 가스 → 물줄기) · 이름 자리(겹치지 않게 · 굵은 곳에만) · 시간 눈금 · 확대 단계 · 폴드 목록.
 *   옛 venueLayout(직선 시간 × 연 bin, 미게재 맨 아래 레인) 테스트의 성질 중 지금도 지키는 것(전 논문 좌표 · 단조 · 미상 열 · 0 나눗셈 · 경계 공유 ·
 *   면적 안 별 · 결정성 · 곡선 = 렌더)은 여기로 옮겼다.
 */
import { describe, it, expect } from "vitest";
import {
  venueRuler, venueSky, condenseOf, streamEdgeYAt, laneSpots, laneLabelSpots, placeAtSpots, axisMarks, venueStageOf, venueListRows,
  monthStart, monthEnd, yearSpan, rulerYears, UNDATED,
  type VenueSkyPaper, type SpotAsk, type ScreenRect,
} from "@/graph/venue-sky";
import { buildVenueLanes } from "@/graph/venue-lanes";

type P = VenueSkyPaper & { venueShort: string | null };
const p = (id: string, slug: string | null, t: number | null, extra: Partial<P> = {}): P =>
  ({ id, venueSlug: slug, venueShort: slug ? slug.toUpperCase() : null, t, anchorKey: "residual", r: 7, ...extra });
const OPTS = { width: 1600, height: 420, gasHeight: 210, gasGap: 1, gain: 2, anchorOrder: ["a1", "a2", "residual"], coreFrac: 0.45 };
const sky = (ps: P[], o: Partial<typeof OPTS> = {}) => venueSky(ps, buildVenueLanes(ps), { ...OPTS, ...o });
/** t = 연 + (월 − 0.5)/12 (G2Node.t 규약). */
const ym = (y: number, m: number) => y + (m - 0.5) / 12;

describe("시간 자 venueRuler — 별빛 띠와 같은 규칙(별이 몰린 달을 넓힌다)", () => {
  it("단조 · 기간 = 가장 이른 해 첫날 ~ 가장 늦은 달 끝 · 양끝이 x0·x1", () => {
    const r = venueRuler([ym(2020, 3), ym(2022, 7), ym(2021, 1)], -800, 800, 2);
    expect(r.from).toBe(2020);
    expect(r.to).toBeCloseTo(2022 + 7 / 12, 9);
    expect(r.xOf(r.from)).toBeCloseTo(-800, 6);
    expect(r.xOf(r.to)).toBeCloseTo(800, 6);
    let prev = -Infinity;
    for (let t = r.from; t <= r.to; t += 1 / 48) { const x = r.xOf(t); expect(x).toBeGreaterThanOrEqual(prev - 1e-9); prev = x; }
  });

  it("별이 많은 달은 넓고 빈 달은 좁다 — 칸 폭 = 한 달 × (1 + 이득 × 별 수)", () => {
    const ts = [ym(2020, 1), ...Array.from({ length: 10 }, () => ym(2020, 6))];
    const r = venueRuler(ts, 0, 1000, 2);
    const w = (m: number) => r.xOf(2020 + m / 12) - r.xOf(2020 + (m - 1) / 12);
    expect(w(6) / w(3)).toBeCloseTo(21, 6); // 10편 달(1 + 2 × 10) ÷ 빈 달(1)
    expect(w(1) / w(3)).toBeCloseTo(3, 6);  // 1편 달(1 + 2) ÷ 빈 달
  });

  it("이 서재 같은 분포(옛 해 드묾 · 최근 몰림)에서 최근 두 해가 직선 자보다 넓다 — 벽이 사라진다", () => {
    const ts: number[] = [];
    for (let y = 2013; y <= 2022; y++) for (let i = 0; i < 11; i++) ts.push(ym(y, 1 + (i % 12)));
    for (let i = 0; i < 213; i++) ts.push(ym(2025 + (i % 2), 1 + (i % 11)));
    const r = venueRuler(ts, 0, 1000, 2);
    const recent = (r.xOf(r.to) - r.xOf(2025)) / 1000;
    const linear = (r.to - 2025) / (r.to - r.from);
    expect(linear).toBeLessThan(0.16);
    expect(recent).toBeGreaterThan(0.4);
  });

  it("windowTs(빛줄기가 시작하는 arXiv 달)는 기간만 넓히고 칸 폭(밀도)은 바꾸지 않는다", () => {
    const base = venueRuler([ym(2024, 6), ym(2025, 6)], 0, 1000, 2);
    const wide = venueRuler([ym(2024, 6), ym(2025, 6)], 0, 1000, 2, [ym(2023, 2)]);
    expect(wide.from).toBe(2023);
    expect(base.from).toBe(2024);
    // 2024년 6월 칸 ÷ 2024년 1월 칸은 둘 다 3배(1편 달 ÷ 빈 달)
    const ratio = (r: typeof base) => (r.xOf(2024 + 6 / 12) - r.xOf(2024 + 5 / 12)) / (r.xOf(2024 + 1 / 12) - r.xOf(2024));
    expect(ratio(base)).toBeCloseTo(3, 6);
    expect(ratio(wide)).toBeCloseTo(3, 6);
  });

  it("빈 입력도 유한한 자 · 달 첫날·끝 · 해 칸 · 해 목록", () => {
    const r = venueRuler([], 0, 100, 2);
    expect(Number.isFinite(r.xOf(2020.5))).toBe(true);
    expect(monthStart(ym(2026, 6))).toBeCloseTo(2026 + 5 / 12, 9);
    expect(monthEnd(ym(2026, 6))).toBeCloseTo(2026 + 6 / 12, 9);
    const r2 = venueRuler([ym(2024, 2), ym(2026, 3)], 0, 100, 2);
    expect(rulerYears(r2)).toEqual([2024, 2025, 2026]);
    const s = yearSpan(r2, 2026);
    expect(s.b).toBeCloseTo(100, 6); // 마지막 해는 기간 끝(3월 끝)에서 자른다
  });
});

describe("venueSky — 물줄기(해마다 편수 쌓기)", () => {
  const ps = [
    p("n1", "neurips", ym(2020, 3)), p("n2", "neurips", ym(2021, 5)), p("n3", "neurips", ym(2021, 8)), p("n4", "neurips", ym(2022, 1)),
    p("i1", "iclr", ym(2021, 2)), p("i2", "iclr", ym(2021, 9)), p("i3", "iclr", ym(2022, 4)),
    p("m1", "aaai", ym(2020, 7)), p("m2", "chi", ym(2022, 6)),
    p("u1", null, ym(2021, 4)), p("u2", null, ym(2022, 9), { anchorKey: "a1" }), p("u3", null, ym(2022, 10), { anchorKey: "a2" }),
  ];
  const g = sky(ps);

  it("모든 논문이 좌표를 받는다(물줄기 · 가스 — 계보 극좌표 폴백에 빠지지 않는다)", () => {
    for (const x of ps) expect(g.pos.has(x.id)).toBe(true);
    expect([...g.pos.values()].every((v) => Number.isFinite(v.x) && Number.isFinite(v.y))).toBe(true);
  });

  it("미게재는 물줄기가 아니다 — 물줄기는 명명·기타만(위 → 아래 편수 순, 기타 끝)", () => {
    expect(g.lanes.map((l) => l.key)).toEqual(["named:neurips", "named:iclr", "minor"]);
    expect(g.pos.get("u1")!.gas).toBe(true);
    expect(g.pos.get("n1")!.gas).toBe(false);
  });

  it("x는 시간에 단조(다른 달) · 같은 달 별은 그 달 칸 가운데 80%에 서로 다른 x", () => {
    expect(g.pos.get("n1")!.x).toBeLessThan(g.pos.get("n2")!.x);
    expect(g.pos.get("n2")!.x).toBeLessThan(g.pos.get("n3")!.x);
    const same = sky([p("a", "neurips", ym(2020, 6)), p("b", "neurips", ym(2020, 6)), p("c", "neurips", ym(2020, 6)), p("d", "neurips", ym(2021, 6))]);
    const xs = ["a", "b", "c"].map((id) => same.pos.get(id)!.x);
    expect(new Set(xs.map((x) => x.toFixed(6))).size).toBe(3);
    const lo = same.ruler.xOf(2020 + 5 / 12), hi = same.ruler.xOf(2020 + 6 / 12);
    for (const x of xs) { expect(x).toBeGreaterThan(lo); expect(x).toBeLessThan(hi); }
  });

  it("경계 공유 — 정점마다 위 물줄기 아랫선 = 아래 물줄기 윗선(빈 틈 0 · 겹침 0)", () => {
    for (let v = 0; v < g.lanes[0].bands.length; v++) {
      for (let i = 0; i + 1 < g.lanes.length; i++) {
        expect(g.lanes[i].bands[v].yBot).toBeCloseTo(g.lanes[i + 1].bands[v].yTop, 9);
      }
    }
  });

  it("두께 = 그해 편수 × perPaper · 가장 두꺼운 해가 height · 묶음은 원점 가운데", () => {
    const at2021 = g.lanes.map((l) => l.bands.find((b) => b.bin === 2021 && !b.cap)!);
    expect(at2021[0].yBot - at2021[0].yTop).toBeCloseTo(2 * g.perPaper, 9); // NeurIPS 2021: 2편
    expect(at2021[1].yBot - at2021[1].yTop).toBeCloseTo(2 * g.perPaper, 9); // ICLR 2021: 2편
    expect(g.perPaper).toBeCloseTo(420 / 4, 9); // 가장 많은 해 = 2021·2022 물줄기 합 4편
    expect(at2021[0].yTop + at2021[2].yBot).toBeCloseTo(0, 9);
  });

  it("양끝 마개 — 띠가 시간 자 끝까지(첫·끝 해 두께 그대로)", () => {
    const b = g.lanes[0].bands;
    expect(b[0].cap).toBe(true);
    expect(b[0].x).toBeCloseTo(g.ruler.x0, 9);
    expect(b[b.length - 1].cap).toBe(true);
    expect(b[b.length - 1].x).toBeCloseTo(g.ruler.x1, 9);
    expect(b[b.length - 1].yBot - b[b.length - 1].yTop).toBeCloseTo(b[b.length - 2].yBot - b[b.length - 2].yTop, 9);
  });

  it("별은 제 물줄기 곡선 안(렌더와 같은 곡선) — 코어(r × coreFrac)가 들 자리가 있으면 코어까지", () => {
    for (const l of g.lanes) {
      const top = l.bands.map((b) => ({ x: b.x, y: b.yTop })), bot = l.bands.map((b) => ({ x: b.x, y: b.yBot }));
      const ids = l.lane.ids;
      for (const id of ids) {
        const s = g.pos.get(id)!;
        const t = streamEdgeYAt(top, s.x), b = streamEdgeYAt(bot, s.x);
        const rc = Math.min(s.r * OPTS.coreFrac, (b - t) / 2);
        expect(s.y).toBeGreaterThanOrEqual(t + rc - 1e-6);
        expect(s.y).toBeLessThanOrEqual(b - rc + 1e-6);
      }
    }
  });

  it("결정적 — 같은 입력은 같은 좌표", () => {
    const again = sky(ps);
    for (const x of ps) expect(again.pos.get(x.id)).toEqual(g.pos.get(x.id));
  });

  it("날짜 없는 별은 시간 자 왼쪽 미상 열 · 전부 같은 달이어도 0 나눗셈 없음", () => {
    const u = sky([p("d1", "neurips", ym(2020, 1)), p("d2", "neurips", ym(2021, 1)), p("d3", "neurips", null)]);
    expect(u.undatedX).not.toBeNull();
    expect(u.pos.get("d3")!.x).toBeLessThan(u.ruler.x0);
    expect(u.pos.get("d3")!.bin).toBe(UNDATED);
    const one = sky([p("a", "neurips", ym(2020, 1)), p("b", "neurips", ym(2020, 1)), p("c", "neurips", ym(2020, 1))]);
    for (const id of ["a", "b", "c"]) { const s = one.pos.get(id)!; expect(Number.isFinite(s.x) && Number.isFinite(s.y)).toBe(true); }
  });

  it("빈 입력 · 빈 레인 — 빈 자리", () => {
    expect(venueSky([], [], OPTS).pos.size).toBe(0);
  });

  it("테두리 상자가 모든 별을 담는다", () => {
    for (const s of g.pos.values()) {
      expect(s.x).toBeGreaterThanOrEqual(g.box.x0 - 1e-6);
      expect(s.x).toBeLessThanOrEqual(g.box.x1 + 1e-6);
      expect(s.y).toBeGreaterThanOrEqual(g.box.y0 - 1e-6);
      expect(s.y).toBeLessThanOrEqual(g.box.y1 + 1e-6);
    }
  });
});

describe("성간 가스(안 ②) — 게재 전은 물줄기 아래 구름, 물줄기를 밀지 않는다", () => {
  const streams = [p("n1", "neurips", ym(2025, 2)), p("n2", "neurips", ym(2025, 8)), p("n3", "neurips", ym(2026, 3)), p("i1", "iclr", ym(2026, 4)), p("i2", "iclr", ym(2025, 4)), p("i3", "iclr", ym(2026, 6))];
  const gas = [
    p("g1", null, ym(2026, 2), { anchorKey: "a2" }), p("g2", null, ym(2026, 5), { anchorKey: "a1" }), p("g3", null, ym(2026, 7), { anchorKey: "residual" }),
    p("g4", null, ym(2026, 7), { anchorKey: "a1" }), p("g5", null, ym(2025, 9), { anchorKey: "a1" }),
  ];
  const withGas = sky([...streams, ...gas]);

  it("가스 별은 그 x의 물줄기 아랫선 + 틈보다 아래(가스 윗선 ~ 아랫선 사이)", () => {
    for (const x of gas) {
      const s = withGas.pos.get(x.id)!;
      expect(s.gas).toBe(true);
      const top = streamEdgeYAt(withGas.gasTop, s.x), bot = streamEdgeYAt(withGas.gasBot, s.x);
      const bandBottom = streamEdgeYAt(withGas.lanes[withGas.lanes.length - 1].bands.map((b) => ({ x: b.x, y: b.yBot })), s.x);
      expect(top).toBeCloseTo(bandBottom + OPTS.gasGap * withGas.perPaper, 6);
      expect(s.y).toBeGreaterThanOrEqual(top - 1e-6);
      expect(s.y).toBeLessThanOrEqual(bot + 1e-6);
    }
  });

  it("가스가 물줄기를 밀지 않는다 — 가스를 더해도 물줄기 정점의 두께·가운데가 그대로", () => {
    const only = sky(streams, {});
    // 시간 자가 같도록(가스 별도 자를 넓힌다) 정점은 bin으로 맞춰 본다 — 두께와 세로 자리는 bin만으로 정해진다.
    for (let i = 0; i < only.lanes.length; i++) {
      for (const b of only.lanes[i].bands.filter((x) => !x.cap)) {
        const o = withGas.lanes[i].bands.find((x) => x.bin === b.bin && !x.cap)!;
        expect(o.yTop).toBeCloseTo(b.yTop, 9);
        expect(o.yBot).toBeCloseTo(b.yBot, 9);
      }
    }
  });

  it("가스 층 = 하늘의 앵커 순서(없는 키는 이름순 뒤 · 잔여 끝) · 그 해 두께를 앵커 편수 몫으로 나눈다", () => {
    expect(withGas.strata.map((s) => s.key)).toEqual(["a1", "a2", "residual"]);
    const at = (key: string) => withGas.strata.find((s) => s.key === key)!.bands.find((b) => b.bin === 2026 && !b.cap)!;
    const total = at("residual").yBot - at("a1").yTop;
    expect((at("a1").yBot - at("a1").yTop) / total).toBeCloseTo(2 / 4, 9); // 2026 가스 4편 중 a1 2편
    expect((at("a2").yBot - at("a2").yTop) / total).toBeCloseTo(1 / 4, 9);
  });

  it("가스 두께 = gasHeight × √(그해 편수 ÷ 가장 많은 해) — 구름은 면적이 편수를 읽게 하지 않는다", () => {
    const t26 = withGas.gasYears.find((y) => y.year === 2026)!, t25 = withGas.gasYears.find((y) => y.year === 2025)!;
    expect(t26.thick).toBeCloseTo(OPTS.gasHeight, 6);
    expect(t25.thick).toBeCloseTo(OPTS.gasHeight * Math.sqrt(1 / 4), 6);
  });

  it("해마다 게재 전 수와 그해 논문 수(발표 시기 기준) — 지도 글 '2026년 4편 · 그해 논문의 50%'의 재료", () => {
    const y26 = withGas.gasYears.find((y) => y.year === 2026)!;
    expect([y26.count, y26.total]).toEqual([4, 7]); // 물줄기 3 + 가스 4
    expect(withGas.gasCount).toBe(5);
  });
});

describe("빛줄기(안 ②) — arXiv 뒤 해를 넘겨 학회·저널에 실린 논문", () => {
  it("condenseOf — 학회 해 > arXiv 해만(같은 해·이른 해·모름·미게재는 아니다) · arXiv 달이 없으면 발표 시기", () => {
    expect(condenseOf({ venueSlug: "iclr", t: ym(2025, 11), arxivT: ym(2025, 11), venueYear: 2026 })).toEqual({ arxivT: ym(2025, 11), venueYear: 2026 });
    expect(condenseOf({ venueSlug: "iclr", t: ym(2026, 2), arxivT: ym(2026, 2), venueYear: 2026 })).toBeNull();
    expect(condenseOf({ venueSlug: "iclr", t: ym(2018, 6), arxivT: ym(2018, 6), venueYear: 2017 })).toBeNull();
    expect(condenseOf({ venueSlug: "iclr", t: ym(2025, 6), arxivT: ym(2025, 6), venueYear: null })).toBeNull();
    expect(condenseOf({ venueSlug: null, t: ym(2025, 6), arxivT: ym(2025, 6), venueYear: 2026 })).toBeNull();
    expect(condenseOf({ venueSlug: "iclr", t: ym(2024, 6), arxivT: null, venueYear: 2025 })).toEqual({ arxivT: ym(2024, 6), venueYear: 2025 });
  });

  const ps = [
    p("c", "iclr", ym(2025, 10), { arxivT: ym(2025, 10), venueYear: 2026 }), // 빛줄기
    p("s", "iclr", ym(2026, 2), { arxivT: ym(2026, 2), venueYear: 2026 }),   // 같은 해 — 길 없음
    p("x", "iclr", ym(2024, 3)),
    p("g1", null, ym(2025, 10)), p("g2", null, ym(2025, 11)), p("g3", null, ym(2026, 5)),
  ];
  const g = sky(ps);

  it("별은 학회 해 물줄기에 — x는 그 해 칸 안(달은 모른다) · 그해 편수로 센다", () => {
    const s = g.pos.get("c")!;
    const span = yearSpan(g.ruler, 2026);
    expect(s.gas).toBe(false);
    expect(s.bin).toBe(2026);
    expect(s.x).toBeGreaterThan(span.a);
    expect(s.x).toBeLessThan(span.b);
    const iclr2026 = g.lanes[0].bands.find((b) => b.bin === 2026 && !b.cap)!;
    expect(iclr2026.count).toBe(2); // c(2025 arXiv → 2026) + s
  });

  it("길 = 가스 안 arXiv 달 자리 → 물줄기의 그 별(가스 윗선 ~ 아랫선 사이에서 시작해 별에서 끝난다)", () => {
    expect(g.paths).toHaveLength(1);
    const path = g.paths[0];
    expect(path.id).toBe("c");
    expect(path.from.x).toBeCloseTo(g.ruler.xOf(ym(2025, 10)), 6);
    const top = streamEdgeYAt(g.gasTop, path.from.x), bot = streamEdgeYAt(g.gasBot, path.from.x);
    expect(path.from.y).toBeGreaterThanOrEqual(top - 1e-6);
    expect(path.from.y).toBeLessThanOrEqual(bot + 1e-6);
    expect(path.to).toEqual({ x: g.pos.get("c")!.x, y: g.pos.get("c")!.y });
    expect(path.from.x).toBeLessThan(path.to.x); // 시간은 오른쪽으로 — 가스에서 나중의 물줄기로
  });

  it("같은 해에 실린 논문 · 게재 전 논문은 길이 없다(같은 해는 제 달 그대로, 게재 전은 가스에 남는다)", () => {
    expect(g.paths.some((x) => x.id === "s")).toBe(false);
    expect(g.pos.get("s")!.bin).toBe(2026);
    expect(g.pos.get("g1")!.gas).toBe(true);
  });

  it("arXiv 달이 다른 별보다 이르면 시간 자 기간이 그 달까지 넓어진다(길의 시작이 띠 밖으로 잘리지 않게)", () => {
    const early = sky([p("e", "iclr", ym(2024, 6), { arxivT: ym(2021, 3), venueYear: 2024 }), p("y", "iclr", ym(2024, 8)), p("z", "iclr", ym(2025, 1))]);
    expect(early.ruler.from).toBe(2021);
    expect(early.paths[0].from.x).toBeGreaterThan(early.ruler.x0 - 1e-9);
  });
});

describe("streamEdgeYAt — 렌더 곡선(quadraticCurveTo)과 같은 곡선", () => {
  const pts = [{ x: 0, y: 100 }, { x: 20, y: 60 }, { x: 40, y: 70 }];
  it("양끝 정점은 지나고 가운데 정점은 제어점이라 지나지 않는다", () => {
    expect(streamEdgeYAt(pts, 0)).toBeCloseTo(100, 6);
    expect(streamEdgeYAt(pts, 40)).toBeCloseTo(70, 6);
    expect(streamEdgeYAt(pts, 20)).not.toBeCloseTo(60, 1);
  });
  it("렌더 곡선을 표본으로 그린 y와 임의 x에서 같다", () => {
    const sample = (xq: number) => {
      const mid = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      const segs: [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }][] = [];
      let cur = pts[0];
      for (let i = 1; i < pts.length; i++) { const m = mid(pts[i - 1], pts[i]); segs.push([cur, pts[i - 1], m]); cur = m; }
      let best = { d: Infinity, y: 0 };
      for (const [a, c, b] of segs) for (let s = 0; s <= 2000; s++) {
        const u = s / 2000, v = 1 - u;
        const x = v * v * a.x + 2 * v * u * c.x + u * u * b.x, y = v * v * a.y + 2 * v * u * c.y + u * u * b.y;
        if (Math.abs(x - xq) < best.d) best = { d: Math.abs(x - xq), y };
      }
      if (xq > cur.x) return cur.y + (pts[pts.length - 1].y - cur.y) * ((xq - cur.x) / (pts[pts.length - 1].x - cur.x));
      return best.y;
    };
    for (const xq of [3, 9.5, 17, 26, 33, 38]) expect(streamEdgeYAt(pts, xq)).toBeCloseTo(sample(xq), 1); // 표본 2000점 — 0.05 안
  });
  it("범위 밖은 양끝 y · 점 하나·없음 방어", () => {
    expect(streamEdgeYAt(pts, -5)).toBe(100);
    expect(streamEdgeYAt(pts, 99)).toBe(70);
    expect(streamEdgeYAt([], 5)).toBe(0);
    expect(streamEdgeYAt([{ x: 0, y: 42 }], 5)).toBe(42);
  });
});

describe("이름 자리 — 겹치지 않게, 굵은 곳에만(확대 단계마다)", () => {
  const overlaps = (a: ScreenRect, b: ScreenRect) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
  const bounds: ScreenRect = { x0: 0, y0: 0, x1: 1000, y1: 600 };

  it("놓인 이름끼리 절대 겹치지 않는다(무작위 400개 · pad 포함)", () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const asks: SpotAsk[] = Array.from({ length: 400 }, (_, i) => ({
      key: `k${i}`, priority: rnd() * 100, w: 20 + rnd() * 120, h: 12,
      spots: Array.from({ length: 4 }, () => ({ x: rnd() * 1000, y: rnd() * 600 })),
    }));
    const placed = [...placeAtSpots(asks, { bounds, pad: 3 }).values()];
    expect(placed.length).toBeGreaterThan(20);
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i].rect, b = placed[j].rect;
      expect(overlaps({ x0: a.x0 - 1.5, y0: a.y0 - 1.5, x1: a.x1 + 1.5, y1: a.y1 + 1.5 }, b)).toBe(false);
    }
    for (const r of placed) { expect(r.rect.x0).toBeGreaterThanOrEqual(0); expect(r.rect.x1).toBeLessThanOrEqual(1000); }
  });

  it("우선순위가 높은 이름이 자리를 먼저 가진다 · 막히면 다음 후보 자리 · 자리가 없으면 숨는다 · 영역 밖은 안 된다", () => {
    const placed = placeAtSpots([
      { key: "low", priority: 1, w: 100, h: 12, spots: [{ x: 500, y: 300 }] },
      { key: "high", priority: 9, w: 100, h: 12, spots: [{ x: 500, y: 300 }] },
      { key: "mid", priority: 5, w: 100, h: 12, spots: [{ x: 500, y: 300 }, { x: 500, y: 330 }] },
      { key: "out", priority: 9, w: 100, h: 12, spots: [{ x: 990, y: 300 }] },
    ], { bounds, pad: 2 });
    expect(placed.get("high")!.spot).toBe(0);
    expect(placed.get("mid")!.spot).toBe(1);
    expect(placed.has("low")).toBe(false);
    expect(placed.has("out")).toBe(false);
  });

  it("물줄기 이름 후보 = 가장 굵은 해부터(마개·빈 해 제외) · 화면에서 글자 높이만큼 굵은 곳만 — 줄이면 큰 물줄기만, 당기면 작은 물줄기도", () => {
    const ps = [
      ...Array.from({ length: 6 }, (_, i) => p(`n${i}`, "neurips", ym(2025, 1 + i))),
      p("n6", "neurips", ym(2024, 3)),
      p("c1", "cvpr", ym(2023, 5)), p("c2", "cvpr", ym(2024, 5)), p("c3", "cvpr", ym(2025, 5)),
    ];
    const g = sky(ps);
    const neurips = g.lanes.find((l) => l.key === "named:neurips")!, cvpr = g.lanes.find((l) => l.key === "named:cvpr")!;
    const spots = laneSpots(neurips.bands);
    expect(spots[0].bin).toBe(2025);
    expect(spots.every((s) => s.thick > 0)).toBe(true);
    expect(spots.some((s) => s.bin === 2023)).toBe(false); // NeurIPS 2023 = 0편
    const id = (v: number) => v;
    const fitPx = 13 * 1.15;
    // Z0 — 줌이 작으면 굵은 물줄기(NeurIPS 6편 해)만 이름 자리가 있다
    const k0 = fitPx / (6 * g.perPaper) * 1.01;
    expect(laneLabelSpots(neurips.bands, id, id, k0, fitPx).length).toBeGreaterThan(0);
    expect(laneLabelSpots(cvpr.bands, id, id, k0, fitPx)).toHaveLength(0);
    // 당기면(그해 1편 물줄기도 글자 높이 이상) 작은 물줄기 이름 자리가 생긴다
    const k2 = fitPx / g.perPaper * 1.01;
    expect(laneLabelSpots(cvpr.bands, id, id, k2, fitPx).length).toBeGreaterThan(0);
  });

  it("세 단계(Z0 · Z1 · Z2) 모두 — 물줄기 이름 + 별 이름을 한 번에 놓아도 겹침 0, 단계가 오를수록 이름이 는다", () => {
    const ps: P[] = [];
    const venues = ["neurips", "icml", "iclr", "cvpr", "chi", "acl"];
    let n = 0;
    for (let y = 2018; y <= 2026; y++) for (const v of venues) for (let i = 0; i < 1 + ((y + v.length) % 4); i++) ps.push(p(`${v}${n++}`, v, ym(y, 1 + ((n * 5) % 12))));
    for (let i = 0; i < 60; i++) ps.push(p(`gas${i}`, null, ym(2025 + (i % 2), 1 + (i % 11))));
    const g = sky(ps);
    const fitPx = 13 * 1.15;
    const shown: number[] = [];
    for (const k of [0.5, 1.0, 2.5]) {
      const sx = (x: number) => 500 + (x - (g.box.x0 + g.box.x1) / 2) * k, sy = (y: number) => 300 + (y - (g.box.y0 + g.box.y1) / 2) * k;
      const asks: SpotAsk[] = [];
      for (const l of g.lanes) asks.push({ key: l.key, priority: 1e6 + l.lane.count, w: 90, h: 15, spots: laneLabelSpots(l.bands, sx, sy, k, fitPx) });
      if (k >= 1) for (const [id, s] of g.pos) asks.push({ key: id, priority: 1, w: 70, h: 13, spots: [{ x: sx(s.x), y: sy(s.y) + 10 }, { x: sx(s.x) + 40, y: sy(s.y) }] });
      const placed = [...placeAtSpots(asks, { bounds, pad: 3 }).values()];
      for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) expect(overlaps(placed[i].rect, placed[j].rect)).toBe(false);
      shown.push(placed.length);
    }
    expect(shown[0]).toBeLessThan(shown[1]); // Z0은 굵은 물줄기 이름만 — Z1부터 별 이름이 더해진다
  });
});

describe("시간 눈금 axisMarks", () => {
  const ts = [ym(2013, 1), ym(2015, 6), ...Array.from({ length: 400 }, (_, i) => ym(2025 + (i % 2), 1 + (i % 11)))];
  const r = venueRuler(ts, 0, 1000, 2);
  const opts = { yearW: 30, monthW: 24, minTickPx: 5, gap: 8, monthText: (m: number) => `${m}월` };
  const rects = (ls: { x: number; kind: string }[]) => ls.map((l) => ({ x0: l.x - (l.kind === "year" ? 15 : 12), x1: l.x + (l.kind === "year" ? 15 : 12) }));

  it("글자는 겹치지 않는다 · 마지막 해는 늘 적힌다 · 해 이름은 그 해 1월 눈금 자리", () => {
    const { marks, labels } = axisMarks(r, (x) => x, { left: 0, right: 1000 }, opts);
    const rs = rects(labels);
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) expect(rs[i].x0 < rs[j].x1 && rs[i].x1 > rs[j].x0).toBe(false);
    const y26 = labels.find((l) => l.text === "2026")!;
    expect(y26).toBeDefined();
    expect(y26.x).toBeCloseTo(r.xOf(2026), 6);
    expect(marks.filter((m) => m.kind === "year").length).toBeGreaterThanOrEqual(13);
  });

  it("넓은 달에는 달 이름이 서고(2025–26), 좁은 해(2013–14)에는 달 눈금이 없다", () => {
    const { marks, labels } = axisMarks(r, (x) => x * 3, { left: 0, right: 3000 }, opts);
    expect(labels.some((l) => l.kind === "month")).toBe(true);
    expect(marks.some((m) => m.kind === "month" && m.t < 2015)).toBe(false);
  });

  it("당겨 본 화면에 그 해 1월 눈금이 없으면 그 해 이름을 화면 왼쪽 끝에 붙인다", () => {
    const k = 12, left = r.xOf(ym(2026, 5)) * k, right = left + 600;
    const { labels } = axisMarks(r, (x) => x * k, { left, right }, opts);
    const sticky = labels.find((l) => l.text === "2026")!;
    expect(sticky).toBeDefined();
    expect(sticky.x).toBeCloseTo(left + opts.yearW / 2, 6);
  });

  it("다음 해 1월 눈금이 화면 왼쪽 바로 옆이면 붙인 이름(앞 해) 대신 그 눈금 이름이 선다", () => {
    const k = 12, left = r.xOf(2026) * k - 10, right = left + 600;
    const { labels } = axisMarks(r, (x) => x * k, { left, right }, opts);
    expect(labels.some((l) => l.text === "2026")).toBe(true);
    expect(labels.some((l) => l.text === "2025")).toBe(false);
  });
});

describe("확대 단계 — 첫 구도(은하수 전체) 줌에 견준 배율", () => {
  it("Z0 < ×2 ≤ Z1 < ×4.5 ≤ Z2 — 화면마다 첫 줌이 달라도 같은 배율에서 같은 단계", () => {
    for (const home of [0.27, 0.45, 0.67]) {
      expect(venueStageOf(home, home, 2, 4.5)).toBe(0);
      expect(venueStageOf(home * 1.99, home, 2, 4.5)).toBe(0);
      expect(venueStageOf(home * 2, home, 2, 4.5)).toBe(1);
      expect(venueStageOf(home * 4.5, home, 2, 4.5)).toBe(2);
    }
  });
});

describe("폴드 목록 venueListRows — 이름표의 짝", () => {
  const ps = [
    { ...p("n1", "neurips", ym(2024, 3)), title: "N1" }, { ...p("n2", "neurips", ym(2026, 8)), title: "N2" }, { ...p("n3", "neurips", ym(2025, 1)), title: "N3" },
    { ...p("c1", "iclr", ym(2025, 11), { arxivT: ym(2025, 11), venueYear: 2026 }), title: "C1" }, { ...p("c2", "iclr", ym(2023, 2)), title: "C2" }, { ...p("c3", "iclr", ym(2024, 2)), title: "C3" },
    { ...p("m1", "chi", ym(2022, 5)), title: "M1" },
    { ...p("u1", null, ym(2026, 9)), title: "U1" }, { ...p("u2", null, ym(2025, 1)), title: "U2" },
  ];
  const rows = venueListRows(buildVenueLanes(ps), ps, { recentN: 2, unpublishedName: "아직 게재 전(arXiv)", minorName: (n) => `기타 ${n}곳` });

  it("지도와 같은 순서 — 편수 순 물줄기 → 기타 → 아직 게재 전 · 이름", () => {
    expect(rows.map((r) => r.name)).toEqual(["ICLR", "NEURIPS", "기타 1곳", "아직 게재 전(arXiv)"]);
    expect(rows.map((r) => r.kind)).toEqual(["named", "named", "minor", "unpublished"]);
    expect(rows[2].members).toBe(1);
  });

  it("해마다 편수(빈 해 0 포함 · 빛줄기 별은 학회 해) · 해 범위", () => {
    const iclr = rows[0];
    expect(iclr.yearFrom).toBe(2022);
    expect(iclr.years).toEqual([0, 1, 1, 0, 1]); // 2022~2026: C2 2023 · C3 2024 · C1 → 2026
    expect([iclr.yearMin, iclr.yearMax]).toEqual([2023, 2026]);
  });

  it("최근 논문 = 발표 시기 늦은 순 recentN편", () => {
    expect(rows[1].recent.map((x) => x.title)).toEqual(["N2", "N3"]);
    expect(rows[3].recent.map((x) => x.title)).toEqual(["U1", "U2"]);
  });
});
