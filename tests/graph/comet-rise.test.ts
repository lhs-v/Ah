/**
 * 혜성 기준(지도 UX 스펙 §11 — 2026-11-18 시안 `?comets=rise|rise-all`, src/graph/comet-rise.ts).
 *   자격 = 꾸준한 증가(citationSteady) ∧ 주 1편 이상 · 점수 = 속도 ÷ (인용 수 + 50) · rise = 영역(앵커, 잔여도 한 영역)마다 상위 20%(올림) ·
 *   rise-all = 전체 상위 20%(올림) · 정규화 = 고른 혜성 전체의 점수 log 자 · 기본(velocity) = 지금 규칙 그대로.
 */
import { describe, it, expect } from "vitest";
import {
  cometRuleOf, pickComets, riseNorm, riseScoreOf, COMET_RULES, GROWTH_SIZE_PRIOR, RISE_MIN_PER_WEEK, type CometCandidate,
} from "@/graph/comet-rise";
import { topShareOf, COMET_TOP_SHARE } from "@/graph/comet-heading";

const node = (id: string, o: Partial<CometCandidate> = {}): CometCandidate => ({
  id, kind: "paper", anchorId: "A", citationVelocity: 10, citationCount: 100, citationSteady: true, ...o,
});
const ids = (m: Map<string, number>) => [...m.keys()].sort();

describe("cometRuleOf — ?comets= 값", () => {
  it("rise·rise-all만 알아듣고 나머지(없음·demo·velocity·오타)는 지금 기준", () => {
    expect(cometRuleOf("rise")).toBe("rise");
    expect(cometRuleOf("velocity")).toBe("velocity"); // 예전 기준 — 비교용
    for (const v of [undefined, null, "", "demo", "rise-all", "RISE", "rise "]) expect(cometRuleOf(v)).toBe("rise-all"); // 기본 = 성장률 전체(11-18)
    expect([...COMET_RULES]).toEqual(["velocity", "rise-all", "rise"]);
  });
});

describe("riseScoreOf — 자격(①)과 점수(②)", () => {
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
  it("꾸준하지 않으면(한 번 뛴 수·이력 부족) 자격 없음", () => {
    expect(riseScoreOf(node("jump", { citationSteady: false, citationVelocity: 400, citationCount: 993 }))).toBeNull();
  });
  it("주당 평균 증가 하한 1 — 1은 자격, 그 아래·null·음수는 없음", () => {
    expect(RISE_MIN_PER_WEEK).toBe(1);
    expect(riseScoreOf(node("one", { citationVelocity: 1 }))).not.toBeNull();
    expect(riseScoreOf(node("slow", { citationVelocity: 0.99 }))).toBeNull();
    expect(riseScoreOf(node("none", { citationVelocity: null }))).toBeNull();
    expect(riseScoreOf(node("neg", { citationVelocity: -3 }))).toBeNull();
  });
  it("스텁은 논문이 아니다", () => {
    expect(riseScoreOf(node("stub:x", { kind: "stub" }))).toBeNull();
  });
});

describe("pickComets rise — 영역별 몫(③)", () => {
  it("영역마다 자격 있는 논문의 상위 20% 올림 — 7편 → 2 · 1편 → 1 · 자격 0(조용한 영역) → 0 · 잔여(anchorId null)도 한 영역", () => {
    const nodes: CometCandidate[] = [
      // A: 자격 7편(속도 1..7, 같은 크기) → ceil(1.4) = 2 → 속도 7·6
      ...Array.from({ length: 7 }, (_, i) => node(`a${i + 1}`, { anchorId: "A", citationVelocity: i + 1 })),
      // B: 자격 1편 → 1(전체에서 보면 가장 작은 점수라도)
      node("b1", { anchorId: "B", citationVelocity: 1, citationCount: 10_000 }),
      // C: 조용한 영역 — 속도는 있지만 자격이 없다(꾸준하지 않음·주 1편 미만) → 0
      node("c1", { anchorId: "C", citationVelocity: 50, citationSteady: false }),
      node("c2", { anchorId: "C", citationVelocity: 0.5 }),
      // 잔여: 자격 6편 → ceil(1.2) = 2
      ...Array.from({ length: 6 }, (_, i) => node(`r${i + 1}`, { anchorId: null, citationVelocity: 10 * (i + 1) })),
      // 스텁은 후보가 아니다
      node("stub:z", { kind: "stub", anchorId: null, citationVelocity: 999 }),
    ];
    const { scoreById } = pickComets(nodes, "rise");
    expect(ids(scoreById)).toEqual(["a6", "a7", "b1", "r5", "r6"]);
    expect(scoreById.get("a7")).toBeCloseTo(7 / 150, 12); // 점수 = 성장률(속도가 아니다)
  });

  it("5편이면 정확히 1편(부동소수 곱 1.0000…이 2편이 되지 않는다) · 동률은 속도 큰 쪽 → id 순으로 몫만큼", () => {
    const five = Array.from({ length: 5 }, (_, i) => node(`p${i}`, { citationVelocity: 10, citationCount: 100 }));
    expect(ids(pickComets(five, "rise").scoreById)).toEqual(["p0"]);
    const tie = [node("x", { citationVelocity: 3, citationCount: 10 }), node("y", { citationVelocity: 6, citationCount: 70 })]; // 3/60 = 6/120
    expect(ids(pickComets(tie, "rise").scoreById)).toEqual(["y"]);
  });
});

describe("pickComets rise-all — 전체 상위 20%(비교용)", () => {
  it("영역 몫 없이 전체에서 올림 — 자격 14편 → 3편, 조용한 영역의 작은 1등은 빠질 수 있다", () => {
    const nodes: CometCandidate[] = [
      ...Array.from({ length: 13 }, (_, i) => node(`a${i + 1}`, { anchorId: "A", citationVelocity: i + 2, citationCount: 50 })),
      node("b1", { anchorId: "B", citationVelocity: 1, citationCount: 10_000 }),
    ];
    const all = pickComets(nodes, "rise-all").scoreById;
    expect(ids(all)).toEqual(["a11", "a12", "a13"]);
    expect(pickComets(nodes, "rise").scoreById.has("b1")).toBe(true); // 영역별이면 B의 1등은 남는다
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
  it("영역마다 따로 재지 않는다 — 조용한 영역의 1등은 제 점수만큼만", () => {
    const nodes = [
      node("a1", { anchorId: "A", citationVelocity: 40, citationCount: 50 }), // 0.4
      node("b1", { anchorId: "B", citationVelocity: 2, citationCount: 150 }), // 0.01
      node("c1", { anchorId: "C", citationVelocity: 4, citationCount: 150 }), // 0.02
    ];
    const { normById } = pickComets(nodes, "rise");
    expect(normById.get("a1")).toBeCloseTo(1, 12);
    expect(normById.get("b1")).toBeCloseTo(0, 12);
    expect(normById.get("c1")).toBeCloseTo(Math.log(2) / Math.log(40), 12);
  });
});

describe("pickComets velocity — 기본(지금 규칙) 그대로", () => {
  const nodes: CometCandidate[] = [
    ...Array.from({ length: 12 }, (_, i) => node(`p${i}`, { citationVelocity: i * 7.5, citationSteady: i % 2 === 0, anchorId: i < 6 ? "A" : null })),
    node("dup", { citationVelocity: 75 }), // 문턱(p10 = 75)과 동률 — 지금 규칙은 함께 든다
    node("null", { citationVelocity: null }),
    node("stub:s", { kind: "stub", citationVelocity: 500 }),
  ];
  it("고르기 = 속도 > 0 중 상위 20%(topShareOf, 동률 포함) · citationSteady·영역·성장률과 무관", () => {
    const { scoreById } = pickComets(nodes, "velocity");
    const before = topShareOf(nodes.filter((n) => n.kind === "paper").map((n) => ({ id: n.id, score: n.citationVelocity })), COMET_TOP_SHARE);
    expect([...scoreById.entries()].sort()).toEqual([...before.entries()].sort());
    expect(ids(scoreById)).toEqual(["dup", "p10", "p11"]);
    // 꾸준한 증가 칸을 바꿔도 지금 기준은 그대로다
    const flipped = nodes.map((n) => ({ ...n, citationSteady: !n.citationSteady }));
    expect(ids(pickComets(flipped, "velocity").scoreById)).toEqual(ids(scoreById));
  });
  it("정규화 = log1p(속도) ÷ log1p(최댓값, 1 이상) — 옮기기 전 graph3-client 계산 그대로", () => {
    const { scoreById, normById } = pickComets(nodes, "velocity");
    const max = Math.max(1, ...scoreById.values());
    for (const [id, v] of scoreById) expect(normById.get(id)).toBeCloseTo(Math.log1p(v) / Math.log1p(max), 12);
    expect(ids(normById)).toEqual(ids(scoreById));
  });
});
