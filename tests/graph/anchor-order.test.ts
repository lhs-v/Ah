/**
 * 하늘의 앵커 순서 한 벌(src/graph/anchor-order.ts — 지도 보기 구조 2026-11-18 · 사용자 결정 "계보의 인용 기준 순서를 함께 쓴다 · 색은 목록 순서").
 * 순서 = 이웃 앵커 사이 서재 인용 합 최대(seriateAreas, 잔여가 있으면 열린 줄) · 안정 = 앵커 집합이 바뀔 때만 다시 계산 · 바뀌면 한 줄 알림.
 */
import { describe, it, expect } from "vitest";
import {
  anchorSetKey, bySkyOrder, citationAnchorOrder, decideSkyOrder, skyOrderNotice, skyOrderReason, skyRank, type SkyOrderRow,
} from "@/graph/anchor-order";
import { seriateAreas } from "@/graph/singularity";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";

const A = [
  { id: "a-ig", name: "Image generation" }, { id: "a-rl", name: "Reinforcement Learning" }, { id: "a-rs", name: "Reasoning" },
  { id: "a-ag", name: "Agents" }, { id: "a-am", name: "Agent Memory" },
];
const cite = (s: string, t: string, tier = "load") => ({ source: s, target: t, type: "cites", tier });
// 논문 → 앵커(잔여 하나 포함)
const papers = [
  { id: "p1", anchorId: "a-ig" }, { id: "p2", anchorId: "a-rl" }, { id: "p3", anchorId: "a-rs" },
  { id: "p4", anchorId: "a-ag" }, { id: "p5", anchorId: "a-am" }, { id: "p6", anchorId: null },
];
// 인용 사슬 ig–rl(3) · rl–rs(2) · rs–ag(2) · ag–am(4) — 열린 줄이면 이 사슬이 이웃이 된다
const links = [
  cite("p2", "p1"), cite("p2", "p1"), cite("p2", "p1"),
  cite("p3", "p2"), cite("p3", "p2"),
  cite("p4", "p3"), cite("p4", "p3"),
  cite("p5", "p4"), cite("p5", "p4"), cite("p5", "p4"), cite("p5", "p4"),
  cite("p6", "p1"), // 잔여 끝은 세지 않는다
  cite("p5", "p1", "nominal"), // 명목 인용은 세지 않는다
];

describe("citationAnchorOrder — 인용 기준 순서(한 함수)", () => {
  it("이웃 인용 합이 가장 큰 열린 줄(잔여 논문이 있으면) — 입력은 이름순으로 seriateAreas에 넘긴 것과 같다", () => {
    const got = citationAnchorOrder(A, papers, links);
    const names = [...A].sort((x, y) => (x.name < y.name ? -1 : 1)).map((a) => a.id);
    const flows = new Map([["a-ig|a-rl", 3], ["a-rl|a-rs", 2], ["a-ag|a-rs", 2], ["a-ag|a-am", 4]]);
    expect(got).toEqual(seriateAreas(names, flows, false));
    // 사슬이 끊기지 않는다: 이웃 쌍마다 인용이 있다
    const idx = (id: string) => got.indexOf(id);
    for (const [a, b] of [["a-ig", "a-rl"], ["a-rl", "a-rs"], ["a-rs", "a-ag"], ["a-ag", "a-am"]]) expect(Math.abs(idx(a) - idx(b))).toBe(1);
  });

  it("논문이 0편인 앵커도 순서에 든다 · 잔여 논문이 없으면 닫힌 원(첫 앵커 고정)", () => {
    const all = [...A, { id: "a-zz", name: "Zero" }];
    expect(citationAnchorOrder(all, papers, links)).toContain("a-zz");
    const noResidual = papers.filter((p) => p.anchorId != null);
    const names = [...A].sort((x, y) => (x.name < y.name ? -1 : 1)).map((a) => a.id);
    const flows = new Map([["a-ig|a-rl", 3], ["a-rl|a-rs", 2], ["a-ag|a-rs", 2], ["a-ag|a-am", 4]]);
    expect(citationAnchorOrder(A, noResidual, links)).toEqual(seriateAreas(names, flows, true));
  });

  it("react-force-graph가 끝을 객체로 바꾼 링크도 읽는다", () => {
    const objLinks = links.map((l) => ({ ...l, source: { id: l.source }, target: { id: l.target } }));
    expect(citationAnchorOrder(A, papers, objLinks)).toEqual(citationAnchorOrder(A, papers, links));
  });
});

describe("anchorSetKey — 집합 서명(색 순서는 넣지 않는다)", () => {
  it("행 순서·position과 무관 · 엔티티가 바뀌면(합침) 달라진다", () => {
    const s1 = [{ id: "x", kind: "task", entityId: "t1" }, { id: "y", kind: "method", entityId: "m1" }];
    expect(anchorSetKey(s1)).toBe(anchorSetKey([...s1].reverse()));
    expect(anchorSetKey(s1)).not.toBe(anchorSetKey([{ id: "x", kind: "task", entityId: "t9" }, s1[1]]));
  });
});

describe("decideSkyOrder — 앵커 집합이 바뀔 때만 다시 정한다", () => {
  const now = new Date("2026-11-18T12:00:00Z");
  const row = (ids: string[], anchorSet: string, previous: SkyOrderRow["previous"] = null): SkyOrderRow =>
    ({ anchorIds: ids, names: ids.map((id) => A.find((a) => a.id === id)?.name ?? id), anchorSet, previous, computedAt: new Date("2026-11-01T00:00:00Z") });

  it("처음(저장 행 없음) — 새로 정해 저장할 행을 내고 알리지 않는다(바뀐 것이 아니다)", () => {
    const d = decideSkyOrder(null, "S1", A, () => ["a-ag", "a-am", "a-ig", "a-rl", "a-rs"], now);
    expect(d.ids).toEqual(["a-ag", "a-am", "a-ig", "a-rl", "a-rs"]);
    expect(d.write).toMatchObject({ anchorIds: d.ids, anchorSet: "S1", previous: null, computedAt: now });
    expect(d.write!.names).toEqual(["Agents", "Agent Memory", "Image generation", "Reinforcement Learning", "Reasoning"]);
    expect(d.change).toBeNull();
  });

  it("안정 — 집합 서명이 같으면 인용이 바뀌어도(compute가 다른 답을 내도) 저장 순서를 그대로 쓰고 쓰지 않는다", () => {
    let called = 0;
    const d = decideSkyOrder(row(["a-rs", "a-rl", "a-ig", "a-ag", "a-am"], "S1"), "S1", A, () => { called++; return ["a-am", "a-ag", "a-ig", "a-rl", "a-rs"]; }, now);
    expect(d.ids).toEqual(["a-rs", "a-rl", "a-ig", "a-ag", "a-am"]);
    expect(d.write).toBeNull();
    expect(called).toBe(0);
    expect(d.change).toBeNull(); // 저장 행에 앞 순서가 없으면 알릴 것이 없다
  });

  it("앵커를 올리면(집합이 바뀌면) 다시 정한다 — 앞 순서를 previous로 남기고 바뀜을 알린다", () => {
    const stored = row(["a-rs", "a-rl", "a-ig", "a-ag"], "S-old");
    const d = decideSkyOrder(stored, "S-new", A, () => ["a-ig", "a-rl", "a-rs", "a-ag", "a-am"], now);
    expect(d.ids).toEqual(["a-ig", "a-rl", "a-rs", "a-ag", "a-am"]);
    expect(d.write).toMatchObject({ anchorSet: "S-new", computedAt: now });
    expect(d.write!.previous).toEqual([
      { id: "a-rs", name: "Reasoning" }, { id: "a-rl", name: "Reinforcement Learning" }, { id: "a-ig", name: "Image generation" }, { id: "a-ag", name: "Agents" },
    ]);
    expect(d.change!.at).toBe(now);
    expect(skyOrderReason(d.change!)).toBe("Agent Memory를 앵커로 올렸");
  });

  it("다음 읽기 — 저장된 바뀜(previous)은 그 행이 서 있는 동안 계속 알린다(닫기는 화면이 기억한다)", () => {
    const prev = [{ id: "a-rs", name: "Reasoning" }, { id: "a-gone", name: "Old Anchor" }];
    const d = decideSkyOrder(row(["a-rs", "a-ag"], "S2", prev), "S2", A, () => [], now);
    expect(d.write).toBeNull();
    expect(d.change!.before).toEqual(prev);
    expect(skyOrderReason(d.change!)).toBe("Agents를 앵커로 올렸고 Old Anchor를 앵커에서 내렸");
  });

  it("저장 순서에 없는 지금 앵커는 이름순으로 끝에 · 사라진 id는 뺀다", () => {
    const d = decideSkyOrder(row(["a-rs", "a-ghost"], "S1"), "S1", A, () => [], now);
    expect(d.ids).toEqual(["a-rs", "a-am", "a-ag", "a-ig", "a-rl"]);
  });
});

describe("bySkyOrder · skyRank — 칩·범례·사람 목록 절·도넛이 같은 순서", () => {
  it("순서에 있는 키는 그 자리 · 잔여는 맨 끝 · 순서에 없는 키는 그 사이(들어온 순서 유지)", () => {
    const order = ["b", "a"];
    expect(bySkyOrder(["a", RESIDUAL_ANCHOR.key, "x", "b", "y"], (k) => k, order)).toEqual(["b", "a", "x", "y", RESIDUAL_ANCHOR.key]);
    const rank = skyRank(order);
    expect(rank("b")).toBeLessThan(rank("a"));
    expect(rank(RESIDUAL_ANCHOR.key)).toBeGreaterThan(rank("zzz"));
  });
});

describe("skyOrderNotice — 한 줄 알림(절대 날짜 + 까닭)", () => {
  it("올림 · 내림 · 이름 바뀜 — 조사는 이름 끝소리로", () => {
    const before = [{ id: "1", name: "Agents" }, { id: "2", name: "Agent Memory" }];
    const after = [{ id: "1", name: "Agent Systems" }, { id: "3", name: "Speaker Diarization" }];
    expect(skyOrderNotice({ before, after }, "2026년 11월 18일")).toBe(
      "2026년 11월 18일에 하늘의 앵커 자리를 다시 정했습니다 — Speaker Diarization을 앵커로 올렸고 Agent Memory를 앵커에서 내렸고 "
      + "Agents가 Agent Systems로 바뀌었습니다. 서로 인용이 많은 앵커끼리 이웃합니다.",
    );
  });
  it("까닭이 없으면(같은 앵커) 날짜와 규칙만", () => {
    const same = [{ id: "1", name: "Agents" }];
    expect(skyOrderNotice({ before: same, after: same }, "2026년 11월 18일")).toBe("2026년 11월 18일에 하늘의 앵커 자리를 다시 정했습니다. 서로 인용이 많은 앵커끼리 이웃합니다.");
  });
});
