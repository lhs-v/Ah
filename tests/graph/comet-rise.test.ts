/**
 * 혜성 기준(지도 UX 스펙 §11, src/graph/comet-rise.ts).
 *   기본 rise = 인용 속도가 있다 ∧ 창 안 보정 점프 없음 ∧ 속도 ÷ (인용 수 + 50) ≥ 주 2% — 몫 없이 문턱을 넘는 논문 전부 ·
 *   꼬리 정규화 = 고른 혜성 전체의 점수 log 자 · 비교용 velocity(`?comets=velocity`) = 예전 규칙(인용 속도 상위 20%) 그대로.
 */
import { describe, it, expect } from "vitest";
import {
  cometRuleOf, pickComets, riseNorm, riseScoreOf, COMET_RULES, GROWTH_SIZE_PRIOR, RISE_MIN_GROWTH_PER_WEEK, type CometCandidate,
} from "@/graph/comet-rise";
import { citationJumpOf, citationVelocityOf, type CitationObservation } from "@/graph/citation-velocity";
import { topShareOf, COMET_TOP_SHARE } from "@/graph/comet-heading";

const node = (id: string, o: Partial<CometCandidate> = {}): CometCandidate => ({
  id, kind: "paper", citationVelocity: 10, citationCount: 100, citationJump: false, ...o,
});
const ids = (m: Map<string, number>) => [...m.keys()].sort();

// 이력 → 후보: query2가 싣는 두 칸(속도·점프)을 같은 함수로 만든다. 인용 수(별 크기)는 재수확 값이라 따로 받는다.
const DAY = 86_400_000;
const NOW = new Date("2026-11-17T00:00:00Z");
const c = (daysAgo: number, citationCount: number): CitationObservation => ({ observedAt: new Date(NOW.getTime() - daysAgo * DAY), citationCount });
const fromHistory = (id: string, rows: CitationObservation[], citationCount: number): CometCandidate => ({
  id, kind: "paper", citationCount, citationVelocity: citationVelocityOf(rows), citationJump: citationJumpOf(rows),
});

describe("cometRuleOf — ?comets= 값", () => {
  it("velocity만 예전 기준 · 없음·demo·rise·첫 시안의 rise-all·오타는 성장률", () => {
    expect(cometRuleOf("velocity")).toBe("velocity"); // 비교용
    for (const v of [undefined, null, "", "demo", "rise", "rise-all", "VELOCITY", "velocity ", "growth"]) expect(cometRuleOf(v)).toBe("rise");
    expect([...COMET_RULES]).toEqual(["rise", "velocity"]); // 고르기 줄 순서: 성장률 · 예전 인용 속도
  });
});

describe("riseScoreOf — 규모 대비 성장률", () => {
  it("점수 = 인용 속도 ÷ (인용 수 + 50) · 인용 수 없음(null)은 0으로", () => {
    expect(GROWTH_SIZE_PRIOR).toBe(50);
    expect(riseScoreOf(node("a", { citationVelocity: 30, citationCount: 250 }))).toBeCloseTo(30 / 300, 12);
    expect(riseScoreOf(node("b", { citationVelocity: 5, citationCount: null }))).toBeCloseTo(5 / 50, 12);
  });
  it("같은 속도면 작은 논문이 앞선다 — 규모 대비", () => {
    const big = riseScoreOf(node("big", { citationVelocity: 100, citationCount: 10_000 }))!;
    const small = riseScoreOf(node("small", { citationVelocity: 5, citationCount: 20 }))!;
    expect(small).toBeGreaterThan(big);
  });
  it("속도가 없거나(이력 6일 미만) 보정 점프가 있으면 null · 스텁은 논문이 아니다", () => {
    expect(riseScoreOf(node("none", { citationVelocity: null }))).toBeNull();
    expect(riseScoreOf(node("jump", { citationJump: true, citationVelocity: 401, citationCount: 993 }))).toBeNull();
    expect(riseScoreOf(node("stub:x", { kind: "stub" }))).toBeNull();
  });
});

describe("pickComets rise — 기본: 주 2% 문턱(몫 없음)", () => {
  it("문턱 2% — 이상은 혜성(경계 포함), 아래는 아니다 · 속도가 커도 규모 대비 느리면 아니다", () => {
    expect(RISE_MIN_GROWTH_PER_WEEK).toBe(0.02);
    const nodes = [
      node("above", { citationVelocity: 3, citationCount: 50 }), // 3%
      node("edge", { citationVelocity: 4, citationCount: 150 }), // 4 ÷ 200 = 2%
      node("below", { citationVelocity: 3.9, citationCount: 150 }), // 1.95%
      node("big", { citationVelocity: 100, citationCount: 10_000 }), // 0.995%
    ];
    expect(ids(pickComets(nodes, "rise").scoreById)).toEqual(["above", "edge"]);
  });

  it("주 1편 하한은 문턱에 들어 있다 — 인용 0편이면 주 1편(0.02 × 50)부터 · 0·음수 속도는 아니다", () => {
    const nodes = [
      node("one", { citationVelocity: 1, citationCount: 0 }),
      node("under", { citationVelocity: 0.99, citationCount: 0 }),
      node("zero", { citationVelocity: 0, citationCount: 0 }),
      node("neg", { citationVelocity: -3, citationCount: 0 }),
    ];
    expect(ids(pickComets(nodes, "rise").scoreById)).toEqual(["one"]);
  });

  it("몫이 없다 — 문턱을 넘는 논문은 전부(10편이 모두 넘으면 10편) · 스텁은 후보가 아니다", () => {
    const ten = Array.from({ length: 10 }, (_, i) => node(`p${i}`, { citationVelocity: 5 + i, citationCount: 100 }));
    const { scoreById } = pickComets([...ten, node("stub:z", { kind: "stub", citationVelocity: 999, citationCount: 0 })], "rise");
    expect(ids(scoreById)).toEqual(ten.map((n) => n.id).sort());
    expect(scoreById.get("p9")).toBeCloseTo(14 / 150, 12); // 점수 = 성장률(속도가 아니다)
  });

  it("보정 점프는 성장률이 높아도 뺀다 — NeRF 모양(0 → 928 뒤 사흘마다 수백씩) · 점프가 창 밖으로 나가면 다시 본다", () => {
    const nerf = fromHistory("nerf", [c(26, 0), c(22, 0), c(19, 0), c(15, 0), c(12, 928), c(9, 993), c(6, 1155), c(3, 1257), c(0, 1490)], 993);
    expect(nerf.citationJump).toBe(true);
    expect(nerf.citationVelocity! / (993 + GROWTH_SIZE_PRIOR)).toBeGreaterThan(0.1); // 점프를 보지 않으면 주 10%를 넘는다
    expect(pickComets([nerf], "rise").scoreById.size).toBe(0);
    const later = fromHistory("nerf", [c(40, 0), c(35, 928), c(12, 950), c(6, 1000), c(0, 1100)], 1100);
    expect(later.citationJump).toBe(false);
    expect(ids(pickComets([later], "rise").scoreById)).toEqual(["nerf"]); // (1100 − 950) ÷ (12/7) = 주 87.5편 ÷ 1150 ≈ 7.6%
  });

  it("한 걸음에 늘어난 작은 논문도 2%를 넘으면 혜성 — 두 구간 연속 증가를 묻지 않는다 · 이력 6일뿐인 새 논문도", () => {
    // 6일 간격 둘 중 뒤 간격만 늘었다(3 → 3 → 8) — 예전 자격(두 간격 모두 증가)에서는 떨어졌다.
    const once = fromHistory("once", [c(12, 3), c(9, 3), c(6, 3), c(3, 3), c(0, 8)], 8);
    expect(once.citationJump).toBe(false); // +5는 앞 값 + 50 안
    expect(ids(pickComets([once], "rise").scoreById)).toEqual(["once"]); // 5 ÷ (12/7) = 주 2.9편 ÷ 58 ≈ 5%
    // 점 둘(6일) — 예전엔 이력 12일 미만이라 자격이 없었다.
    const fresh = fromHistory("fresh", [c(6, 21), c(0, 29)], 29);
    expect(ids(pickComets([fresh], "rise").scoreById)).toEqual(["fresh"]); // 8 ÷ (6/7) = 주 9.3편 ÷ 79 ≈ 12%
  });

  it("2% 아래면 꾸준히 늘어도 아니다 · 속도가 없으면(이력 6일 미만) 크게 늘어 보여도 아니다", () => {
    const slow = fromHistory("slow", [c(18, 1000), c(12, 1006), c(6, 1012), c(0, 1018)], 1018); // 주 7편 ÷ 1068 ≈ 0.66%
    const short = fromHistory("short", [c(5, 0), c(0, 40)], 40);
    expect(short.citationVelocity).toBeNull();
    expect(pickComets([slow, short], "rise").scoreById.size).toBe(0);
  });
});

describe("riseNorm — 꼬리 정규화는 고른 혜성 전체의 점수 log 자", () => {
  it("가장 작은 점수 0 · 가장 큰 점수 1 · 사이는 log 비율 · 하나뿐이면 1 · 없으면 빈 맵", () => {
    const n = riseNorm(new Map([["lo", 0.01], ["mid", 0.1], ["hi", 1]]));
    expect(n.get("lo")).toBeCloseTo(0, 12);
    expect(n.get("mid")).toBeCloseTo(0.5, 12);
    expect(n.get("hi")).toBeCloseTo(1, 12);
    expect([...riseNorm(new Map([["only", 0.03]])).values()]).toEqual([1]);
    expect(riseNorm(new Map()).size).toBe(0);
  });
  it("pickComets — 고른 혜성만 잰다: 문턱에 걸친 혜성 0 · 가장 빠른 혜성 1 · 문턱 아래는 정규화에도 없다", () => {
    const nodes = [
      node("a1", { citationVelocity: 40, citationCount: 50 }), // 0.4
      node("b1", { citationVelocity: 2, citationCount: 50 }), // 0.02
      node("c1", { citationVelocity: 4, citationCount: 50 }), // 0.04
      node("d1", { citationVelocity: 1, citationCount: 50 }), // 0.01 — 문턱 아래
    ];
    const { scoreById, normById } = pickComets(nodes, "rise");
    expect(ids(normById)).toEqual(ids(scoreById));
    expect(ids(normById)).toEqual(["a1", "b1", "c1"]);
    expect(normById.get("a1")).toBeCloseTo(1, 12);
    expect(normById.get("b1")).toBeCloseTo(0, 12);
    expect(normById.get("c1")).toBeCloseTo(Math.log(2) / Math.log(20), 12);
  });
});

describe("pickComets velocity — 비교용(예전 규칙) 그대로", () => {
  const nodes: CometCandidate[] = [
    ...Array.from({ length: 12 }, (_, i) => node(`p${i}`, { citationVelocity: i * 7.5, citationJump: i % 2 === 0 })),
    node("dup", { citationVelocity: 75 }), // 문턱(p10 = 75)과 동률 — 예전 규칙은 함께 든다
    node("null", { citationVelocity: null }),
    node("stub:s", { kind: "stub", citationVelocity: 500 }),
  ];
  it("고르기 = 속도 > 0 중 상위 20%(topShareOf, 동률 포함) · 보정 점프·성장률과 무관", () => {
    const { scoreById } = pickComets(nodes, "velocity");
    const before = topShareOf(nodes.filter((n) => n.kind === "paper").map((n) => ({ id: n.id, score: n.citationVelocity })), COMET_TOP_SHARE);
    expect([...scoreById.entries()].sort()).toEqual([...before.entries()].sort());
    expect(ids(scoreById)).toEqual(["dup", "p10", "p11"]);
    // 점프 칸을 바꿔도 예전 기준은 그대로다
    const flipped = nodes.map((n) => ({ ...n, citationJump: !n.citationJump }));
    expect(ids(pickComets(flipped, "velocity").scoreById)).toEqual(ids(scoreById));
  });
  it("정규화 = log1p(속도) ÷ log1p(최댓값, 1 이상) — 옮기기 전 graph3-client 계산 그대로", () => {
    const { scoreById, normById } = pickComets(nodes, "velocity");
    const max = Math.max(1, ...scoreById.values());
    for (const [id, v] of scoreById) expect(normById.get(id)).toBeCloseTo(Math.log1p(v) / Math.log1p(max), 12);
    expect(ids(normById)).toEqual(ids(scoreById));
  });
});
