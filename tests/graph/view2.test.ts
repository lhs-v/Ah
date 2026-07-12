import { describe, it, expect } from "vitest";
import { timeToX, laneCenterY, laneBands, dimSet, firingPath, tickStep, LANE_GAP } from "@/graph/view2";
import type { G2Link, G2Node } from "@/graph/query2";

const node = (over: Partial<G2Node> & { id: string }): G2Node => ({
  kind: "paper", title: over.id, alias: over.id, lane: "NLP·LLM", t: 2020, isMilestone: false,
  degree: 0, reception: 0, org: null, createdAtMs: 0, ...over,
});
const link = (source: string, target: string, type: G2Link["type"], directed = false): G2Link =>
  ({ source, target, type, weight: 1, directed });

describe("timeToX / tickStep", () => {
  it("시간값을 선형 px로 사상한다 (연 간격 일정)", () => {
    expect(timeToX(2021) - timeToX(2020)).toBeCloseTo(timeToX(2016) - timeToX(2015));
  });
  it("줌 배율에 따라 눈금이 연→분기로 바뀐다", () => {
    expect(tickStep(0.5)).toBe(1); // 축소: 연 단위
    expect(tickStep(3)).toBe(0.25); // 확대: 분기 단위
  });
});

describe("laneCenterY / laneBands", () => {
  it("레인마다 고유 중심 y를 갖는다", () => {
    expect(laneCenterY("NLP·LLM")).not.toBe(laneCenterY("Vision"));
    expect(Math.abs(laneCenterY("NLP·LLM") - laneCenterY("Vision"))).toBeGreaterThanOrEqual(LANE_GAP);
  });
  it("분기별 논문 수 밴드를 만든다 (스무딩 포함, 두께>0)", () => {
    const nodes = [
      node({ id: "a", t: 2020.1 }), node({ id: "b", t: 2020.15 }), node({ id: "c", t: 2023.5, lane: "Vision" }),
    ];
    const bands = laneBands(nodes);
    const llm = bands.find((b) => b.lane === "NLP·LLM")!;
    expect(llm.points.length).toBeGreaterThan(0);
    expect(Math.max(...llm.points.map((p) => p.halfWidth))).toBeGreaterThan(0);
  });
  it("개념 노드(t null)는 밴드 집계에서 제외된다", () => {
    const bands = laneBands([node({ id: "c1", kind: "concept", t: null })]);
    expect(bands).toHaveLength(0);
  });
  it("밀집 분기에서도 halfWidth가 레인 거터를 넘지 않는다 (클램프)", () => {
    const many = Array.from({ length: 12 }, (_, i) => node({ id: `n${i}`, t: 2024.1 }));
    const bands = laneBands(many);
    const max = Math.max(...bands[0].points.map((p) => p.halfWidth));
    expect(max).toBeLessThanOrEqual(LANE_GAP * 0.45);
  });
});

describe("dimSet (검색 k-홉 디밍)", () => {
  const nodes = [node({ id: "a" }), node({ id: "b" }), node({ id: "c" }), node({ id: "d" })];
  const links = [link("a", "b", "cites", true), link("b", "c", "semantic"), link("c", "d", "cites", true)];
  it("깊이 1이면 시드+이웃만 선명하다", () => {
    const visible = dimSet(nodes, links, new Set(["a"]), 1);
    expect(visible).toEqual(new Set(["a", "b"]));
  });
  it("깊이 2면 두 다리 건너까지 (엣지 타입 무관 무방향 탐색)", () => {
    const visible = dimSet(nodes, links, new Set(["a"]), 2);
    expect(visible).toEqual(new Set(["a", "b", "c"]));
  });
  it("시드가 비면 null (디밍 미적용 신호)", () => {
    expect(dimSet(nodes, links, new Set(), 2)).toBeNull();
  });
});

describe("firingPath (시냅스 발화 — cites 과거 방향 추적)", () => {
  it("클릭 노드에서 directed cites를 따라 레벨 순서로 경로를 모은다", () => {
    const links = [
      link("gpt4", "gpt3", "cites", true),
      link("gpt3", "transformer", "cites", true),
      link("gpt3", "bert", "cites", true),
      link("unrelated", "transformer", "cites", true),
      link("gpt4", "x", "semantic"), // cites 아님 — 미포함
    ];
    const levels = firingPath("gpt4", links, 5);
    expect(levels[0]).toEqual([["gpt4", "gpt3"]]);
    expect(levels[1]).toEqual(expect.arrayContaining([["gpt3", "transformer"], ["gpt3", "bert"]]));
    expect(levels.flat().some(([s]) => s === "unrelated")).toBe(false);
  });
  it("깊이 상한을 지킨다", () => {
    const links = [link("a", "b", "cites", true), link("b", "c", "cites", true)];
    expect(firingPath("a", links, 1)).toHaveLength(1);
  });
  it("순환이 있어도 종료한다 (visited 가드)", () => {
    const links = [link("a", "b", "cites", true), link("b", "a", "cites", true)];
    const levels = firingPath("a", links, 10);
    expect(levels.length).toBeLessThanOrEqual(2);
  });
  it("동월 등 방향 미상(directed:false) cites는 발화하지 않는다 (의도 고정)", () => {
    const links = [link("a", "b", "cites", false), link("a", "c", "cites", true)];
    const levels = firingPath("a", links, 3);
    expect(levels.flat()).toEqual([["a", "c"]]);
  });
});
