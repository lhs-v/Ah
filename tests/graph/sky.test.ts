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
