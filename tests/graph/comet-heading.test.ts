/**
 * 혜성 방향(지도 UX 스펙 2026-10-23 §7 "끌어올리는 쪽" — src/graph/comet-heading.ts).
 *   머리 = 서재 안 최근 인용자(연도 ≥ 올해−2)의 무게중심 쪽 · 연도 필터 · 스텁·서재 밖·자기 인용 제외 · 인용자 없음 → null.
 */
import { describe, it, expect } from "vitest";
import { cometHeading, headingFrom, recentCiters, RECENT_CITER_YEARS } from "@/graph/comet-heading";

const NOW = 2026;
const nodes = [
  { id: "c", t: 2019.5, kind: "paper", x: 0, y: 0 },      // 혜성
  { id: "r1", t: 2025.2, kind: "paper", x: 10, y: 0 },    // 최근 인용자
  { id: "r2", t: 2024.0, kind: "paper", x: 10, y: 10 },   // 최근 인용자(올해−2 경계)
  { id: "old", t: 2023.9, kind: "paper", x: -50, y: 0 },  // 오래된 인용자 — 빠진다
  { id: "s", t: 2026, kind: "stub", x: -50, y: -50 },     // 스텁 — 서재 밖
  { id: "nd", t: null, kind: "paper", x: 0, y: -50 },     // 연도 없음 — 빠진다
];
const links = [
  { source: "r1", target: "c", type: "cites" },
  { source: { id: "r2" }, target: { id: "c" }, type: "cites" }, // 라이브러리가 끝을 객체로 바꾼 링크
  { source: "old", target: "c", type: "cites" },
  { source: "s", target: "c", type: "cites" },
  { source: "nd", target: "c", type: "cites" },
  { source: "ghost", target: "c", type: "cites" },          // nodes에 없음 — 서재 밖
  { source: "r1", target: "c", type: "cites" },             // 중복
  { source: "c", target: "r1", type: "cites" },             // 반대 방향(혜성이 인용) — 끌어올리는 쪽 아님
  { source: "r2", target: "c", type: "stub" },              // cites 아님
];

describe("recentCiters", () => {
  it("인용 논문 중 연도 ≥ 올해−2 · 서재 안(스텁·연도 없음·없는 노드 제외) · 중복 없이 링크 순", () => {
    expect(RECENT_CITER_YEARS).toBe(2);
    expect(recentCiters("c", links, nodes, NOW)).toEqual(["r1", "r2"]);
  });
  it("올해가 바뀌면 창도 움직인다(2027 → 2025 이상만)", () => {
    expect(recentCiters("c", links, nodes, 2027)).toEqual(["r1"]);
  });
});

describe("cometHeading — 머리는 인용자 무게중심 쪽", () => {
  it("무게중심 (10, 5) 방향 단위 벡터", () => {
    const h = cometHeading("c", links, nodes, NOW)!;
    const d = Math.hypot(10, 5);
    expect(h.x).toBeCloseTo(10 / d, 10);
    expect(h.y).toBeCloseTo(5 / d, 10);
  });
  it("모드가 바뀌어 좌표가 달라지면 방향도 그 좌표로(전 모드)", () => {
    const moved = nodes.map((n) => (n.id === "r1" || n.id === "r2" ? { ...n, x: 0, y: -20 } : n));
    expect(cometHeading("c", links, moved, NOW)).toEqual({ x: 0, y: -1 });
  });
  it("최근 인용자가 없으면 null(꼬리 없음 — 후광만)", () => {
    expect(cometHeading("c", links.filter((l) => l.source !== "r1" && (l.source as { id?: string }).id !== "r2"), nodes, NOW)).toBeNull();
    expect(cometHeading("c", links, nodes, 2030)).toBeNull();
  });
  it("자기 좌표가 없거나 무게중심이 제자리면 null", () => {
    expect(cometHeading("c", links, nodes.map((n) => (n.id === "c" ? { ...n, x: undefined } : n)), NOW)).toBeNull();
    expect(headingFrom({ x: 0, y: 0 }, [{ x: 1, y: 0 }, { x: -1, y: 0 }])).toBeNull();
    expect(headingFrom({ x: 0, y: 0 }, [])).toBeNull();
  });
});
