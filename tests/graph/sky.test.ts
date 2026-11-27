/**
 * TDD: G-2c §4 — "오늘의 하늘" 순수 투영(skyLayout).
 *   별=논문. x=시간(t 연+월 연속값, 오래된 것 왼쪽 → 최신 오른쪽), 무날짜=왼쪽 미상 여백.
 *   y=id 해시 결정적 jitter(재렌더 안정). isNew=createdAt 최근 14일. 전부 순수 — 캔버스는 컴포넌트 몫.
 */
import { describe, it, expect } from "vitest";
import { skyLayout, SKY_NEW_MS } from "@/graph/sky";

const W = 400;
const H = 120;
const now = Date.parse("2026-07-22T00:00:00Z");

const star = (id: string, t: number | null, createdAtMs = 0, milestone = false) => ({
  id,
  t,
  hue: "#8888ff",
  milestone,
  createdAtMs,
});

describe("skyLayout", () => {
  it("x는 시간 순(오래된 것 왼쪽) — 결정적", () => {
    const out = skyLayout([star("a", 2020), star("b", 2025.5)], { width: W, height: H, now });
    const xa = out.find((s) => s.id === "a")!.x;
    const xb = out.find((s) => s.id === "b")!.x;
    expect(xa).toBeLessThan(xb);
    // 같은 입력 → 같은 출력(결정성)
    const again = skyLayout([star("a", 2020), star("b", 2025.5)], { width: W, height: H, now });
    expect(again).toEqual(out);
  });

  it("무날짜(t=null)는 최소 연도 별보다 왼쪽(미상 여백)", () => {
    const out = skyLayout([star("a", 2020), star("u", null)], { width: W, height: H, now });
    expect(out.find((s) => s.id === "u")!.x).toBeLessThan(out.find((s) => s.id === "a")!.x);
  });

  it("y는 id 해시 jitter — 패딩 안쪽·id별 상이", () => {
    const out = skyLayout([star("a", 2020), star("b", 2020)], { width: W, height: H, now });
    for (const s of out) {
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeLessThanOrEqual(H);
    }
    expect(out[0].y).not.toBe(out[1].y);
  });

  it("isNew: createdAt이 14일 이내면 true, 그 밖은 false", () => {
    const out = skyLayout(
      [star("new", 2025, now - SKY_NEW_MS + 1000), star("old", 2025, now - SKY_NEW_MS - 1000)],
      { width: W, height: H, now },
    );
    expect(out.find((s) => s.id === "new")!.isNew).toBe(true);
    expect(out.find((s) => s.id === "old")!.isNew).toBe(false);
  });

  it("전 논문 동년(span 0)이어도 x는 유한값(0 나눗셈 방어)", () => {
    const out = skyLayout([star("a", 2024), star("b", 2024)], { width: W, height: H, now });
    for (const s of out) expect(Number.isFinite(s.x)).toBe(true);
  });

  it("빈 입력은 빈 출력", () => {
    expect(skyLayout([], { width: W, height: H, now })).toEqual([]);
  });
});

// 2026-11-27 사용자 "Home에서 배경에 보이는 지도도 개선해야 할 거 같아 양 옆으로 좀 잘려 보이는 거 같은데" — 홈 배경만 시간을 직선 눈금으로 재서
// 최근 논문이 오른쪽 6% 안쪽에 벽처럼 몰리고, 띠(33vh)의 양옆·아래가 직선으로 끊겼다. 지도와 같은 시간 눈금(한 함수) + 가장자리 녹이기.
import { edgeFade } from "@/graph/sky";
import { makeRadialScale, R_CORE, R_MAX } from "@/graph/singularity";

describe("skyLayout — 지도와 같은 시간 눈금(로그 나이)", () => {
  it("x = 지도 makeRadialScale의 반지름 비율을 가로로 편 것(같은 함수 — 시간 규칙이 둘이 아니다)", () => {
    const rows = [star("old", 2015), star("mid", 2023.5), star("new", 2026.9)];
    const out = skyLayout(rows, { width: W, height: H, now });
    const scale = makeRadialScale({ minYear: 2015, maxYear: 2026, horizon: 2015 });
    // 같은 달 흩기(아래 describe) 때문에 자리는 그 달 폭(±반 달) 안 — 눈금은 지도의 그 함수다.
    const xAt = (t: number) => (0.06 + ((scale.radius(t) - R_CORE) / (R_MAX - R_CORE)) * 0.88) * W;
    for (const r of rows) {
      const x = out.find((s) => s.id === r.id)!.x;
      expect(x).toBeGreaterThanOrEqual(xAt(r.t! - 0.5 / 12) - 1e-6);
      expect(x).toBeLessThanOrEqual(xAt(Math.min(r.t! + 0.5 / 12, 2027)) + 1e-6);
    }
  });
  it("최근 2년(2025~)이 폭의 30% 넘게 받는다(실측 34%) — 직선 눈금은 14%였다", () => {
    const out = skyLayout([star("a", 2015), star("b", 2025), star("c", 2026.9)], { width: 1000, height: H, now });
    const x = (id: string) => out.find((s) => s.id === id)!.x;
    expect((x("c") - x("b")) / 1000).toBeGreaterThan(0.3);
  });
});

describe("edgeFade — 띠 가장자리 녹이기", () => {
  it("가운데 1 · 양옆 끝 0으로 · 아래 끝 0으로(위는 화면이 따로 어둡게 누른다) · 늘 0~1", () => {
    expect(edgeFade(500, 10, 1000, 300)).toBe(1);
    expect(edgeFade(0, 10, 1000, 300)).toBe(0);
    expect(edgeFade(1000, 10, 1000, 300)).toBe(0);
    expect(edgeFade(500, 300, 1000, 300)).toBe(0);
    expect(edgeFade(30, 10, 1000, 300)).toBeLessThan(edgeFade(90, 10, 1000, 300));
    expect(edgeFade(500, 280, 1000, 300)).toBeLessThan(edgeFade(500, 200, 1000, 300));
    for (const [x, y] of [[-5, 0], [1005, 400], [70, 250]]) {
      const f = edgeFade(x, y, 1000, 300);
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThanOrEqual(1);
    }
  });
  it("skyLayout 별마다 fade(0~1)를 싣는다", () => {
    const out = skyLayout([star("a", 2015), star("b", 2026)], { width: W, height: H, now });
    for (const s of out) expect(s.fade).toBe(edgeFade(s.x, s.y, W, H));
  });
});

// 로그 눈금으로 최근 해를 펴자 같은 달 논문들이 한 세로줄에 서서 점선 기둥이 보였다(2026-11-27 실화면 1440) — 날짜가 달 단위라서.
describe("skyLayout — 같은 달 안에서 흩기", () => {
  it("같은 달 논문들은 한 세로줄에 서지 않는다 — 그 달 폭(±반 달) 안에서 id로 결정적으로 흩는다", () => {
    const rows = Array.from({ length: 30 }, (_, i) => star(`p${i}`, 2026.375));
    const out = skyLayout([star("old", 2015), ...rows], { width: 1000, height: H, now });
    const xs = out.filter((s) => s.id !== "old").map((s) => s.x);
    expect(new Set(xs.map((x) => Math.round(x))).size).toBeGreaterThan(10);
    const scale = makeRadialScale({ minYear: 2015, maxYear: 2026, horizon: 2015 });
    const xAt = (t: number) => (0.06 + ((scale.radius(t) - R_CORE) / (R_MAX - R_CORE)) * 0.88) * 1000;
    for (const x of xs) {
      expect(x).toBeGreaterThanOrEqual(xAt(2026.375 - 0.5 / 12) - 1e-6);
      expect(x).toBeLessThanOrEqual(xAt(2026.375 + 0.5 / 12) + 1e-6);
    }
    expect(skyLayout([star("old", 2015), ...rows], { width: 1000, height: H, now })).toEqual(out);
  });
});
