/** 엔티티 지도 카드 정적 렌더(엔티티 지도 T8 · 스펙 §4) — 숫자·앵커 막대·인용/이동/공저 상위·이동 근거·논문 목록·그 외 목록. */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EntityMapCard, OthersCard } from "@/app/graph/entity-map-card";
import type { EntityEdge, EntityMap, EntityNode } from "@/entity-map/types";

const noop = () => {};
const anchors = [
  { id: "a1", name: "Reasoning", hue: "#6f9dff" },
  { id: "a2", name: "Agents", hue: "#5ecb8a" },
];
const papers: EntityMap["papers"] = {
  p1: { title: "Paper One", year: 2019, slug: "paper-one", anchorIdx: 0 },
  p2: { title: "Paper Two", year: 2021, slug: "paper-two", anchorIdx: 0 },
  p3: { title: "Paper Three", year: 2024, slug: "paper-three", anchorIdx: 1 },
  p4: { title: "Paper Four", year: 2020, slug: "paper-four", anchorIdx: 1 },
  p5: { title: "Paper Five", year: 2023, slug: "paper-five", anchorIdx: null },
};
/** 그 외 7곳 — 예전 상한(5)보다 많아 "상한 없음"을 본다. 편수 desc → 이름 asc. */
const others = {
  count: 7,
  list: [
    { name: "Berkeley", slug: "berkeley", papers: 1 }, { name: "CMU", slug: "cmu", papers: 1 }, { name: "EPFL", slug: "epfl", papers: 1 },
    { name: "KAIST", slug: "kaist", papers: 1 }, { name: "MIT", slug: "mit", papers: 1 }, { name: "Tsinghua", slug: "tsinghua", papers: 1 },
    { name: "UCL", slug: "ucl", papers: 1 },
  ],
};
const years = { min: 2019, max: 2024, histogram: { 2019: 1, 2020: 1, 2021: 1, 2023: 1, 2024: 1 } as Record<number, number> };

function node(over: Partial<EntityNode> & Pick<EntityNode, "id" | "slug" | "name">): EntityNode {
  return {
    kind: "institution", papers: 1, fractional: 1, paperIds: [], years: [], medianYear: null, span: null,
    anchorShare: [], dominant: null, parentId: null, hullGroup: null, selfCites: 0, inLoad: 0, outLoad: 0, citedBy: 0, citeRelations: [], ...over,
  };
}

/** 기관 렌즈: Google(3편) → Meta AI 인용 3건, OpenAI → Google 인용 1건, Google → OpenAI 이동 1건(근거 p3·p5). */
function instMap(): EntityMap {
  const g = node({
    id: "g", slug: "google", name: "Google", papers: 3, fractional: 1.5, paperIds: ["p3", "p1", "p2"],
    years: [2019, 2021, 2024], medianYear: 2021, span: [2019, 2024], anchorShare: [0.75, 0.25], dominant: 0,
    selfCites: 2, inLoad: 4, outLoad: 3,
  });
  const m = node({ id: "m", slug: "meta-ai", name: "Meta AI", paperIds: ["p4"], years: [2020], medianYear: 2020, span: [2020, 2020], anchorShare: [0, 1], dominant: 1 });
  const o = node({ id: "o", slug: "openai", name: "OpenAI", paperIds: ["p5"], years: [2023], medianYear: 2023, span: [2023, 2023] });
  const edges: EntityEdge[] = [
    { source: "g", target: "m", kind: "cite", count: 3, weight: 1, norm: 1, shown: true,
      evidence: [{ citing: "p1", cited: "p4" }, { citing: "p2", cited: "p4" }, { citing: "p3", cited: "p4" }] },
    { source: "o", target: "g", kind: "cite", count: 1, weight: 0.5, norm: 0.5, shown: false,
      evidence: [{ citing: "p5", cited: "p1" }] },
    { source: "g", target: "o", kind: "move", count: 1, weight: 1, norm: 1, shown: true,
      evidence: [{ paper: "p3", authorSlug: "dana", authorName: "Dana" }, { paper: "p5", authorSlug: "eli", authorName: "Eli" }] },
    { source: "m", target: "g", kind: "move", count: 1, weight: 1, norm: 1, shown: true,
      evidence: [{ paper: null, authorSlug: "fay", authorName: "Fay" }] }, // 도착 = 현재 소속(서재 논문 없음)
  ];
  return {
    lens: "institution", collapsed: true, nodes: [g, m, o], edges, others, years, anchors, papers,
    layouts: { time: {}, force: {} }, hulls: [],
  };
}

/** 저자 렌즈: Alice–Bob 공저 2편. */
function authorMap(): EntityMap {
  const a = node({ id: "a", kind: "author", slug: "alice", name: "Alice", papers: 3, paperIds: ["p1", "p2", "p3"], years: [2019, 2021, 2024], medianYear: 2021, span: [2019, 2024], anchorShare: [1, 0], dominant: 0 });
  const b = node({ id: "b", kind: "author", slug: "bob", name: "Bob", papers: 3, paperIds: ["p1", "p2", "p4"], years: [2019, 2020, 2021], medianYear: 2020, span: [2019, 2021] });
  const edges: EntityEdge[] = [
    { source: "a", target: "b", kind: "coauthor", count: 2, weight: 1, norm: 1, shown: true, evidence: [{ paper: "p1" }, { paper: "p2" }] },
  ];
  return {
    lens: "author", collapsed: true, nodes: [a, b], edges, others, years, anchors, papers,
    layouts: { time: {}, force: {} }, hulls: [],
  };
}

const card = (map: EntityMap, id: string, range: [number, number] = [2019, 2024], share?: number[], ego = false) => {
  const node = map.nodes.find((n) => n.id === id)!;
  return renderToStaticMarkup(
    <EntityMapCard
      node={node} map={map} range={range} share={share ?? node.anchorShare} onSelect={noop} onClose={noop} onToggleCollapse={noop}
      ego={ego} onEgo={noop}
    />,
  );
};
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

describe("EntityMapCard", () => {
  it("머리·숫자·앵커 막대(전체 기간) + 상위 기관 펼치기 버튼", () => {
    const html = card(instMap(), "g");
    expect(html).toContain(">기관<");
    expect(html).toContain(">Google<");
    expect(html).toContain('href="/institutions/google?from=');
    expect(html).not.toContain("기관 페이지 →"); // 제목 이름이 링크다(기관 스펙 §17.5)
    expect(html).toContain("중앙값 2021년");
    expect(html).toMatch(/편수<\/div><div[^>]*>3</);
    expect(html).toContain("분수 1.5");
    expect(html).toMatch(/load 유입<\/div><div[^>]*>4</);
    expect(html).toMatch(/load 유출<\/div><div[^>]*>3</);
    expect(html).toContain("자기 인용 2 · 활동 2019–2024");
    expect(html).not.toContain("범위 2019"); // 전체 범위면 "범위 안" 줄 없음
    expect(html).toContain(">앵커 분포<"); // 전체 범위면 섹션 이름에 "범위 안"이 없다
    expect(html).toContain("Reasoning 75%");
    expect(html).toContain("Agents 25%");
    expect(html).toContain("background:#6f9dff");
    expect(html).toContain("상위 기관 펼치기"); // map.collapsed = true
  });

  it("인용 상위 — 방향(→ 인용 금 · ← 피인용 청록)·편수 · 이동 상위 — 근거 두 줄", () => {
    const html = card(instMap(), "g");
    expect(html).toContain("인용 흐름 상위 5");
    expect(html).toContain("이동 상위 5");
    expect(count(html, />→</g)).toBe(2); // Meta AI 인용 · OpenAI 이동
    expect(count(html, />←</g)).toBe(2); // OpenAI의 피인용 · Meta AI에서 온 이동
    expect(html.indexOf("Meta AI")).toBeLessThan(html.indexOf("OpenAI")); // 편수 desc
    expect(html).toContain(">3편<");
    expect(html).toContain(">1편<");
    expect(html).toContain(">1건<");
    expect(html).toContain("Eli · Paper Five"); // 이름 · 논문 제목(연도순 — 2023이 먼저)
    expect(html).toContain("Dana · Paper Three");
    expect(html.indexOf("Eli · Paper Five")).toBeLessThan(html.indexOf("Dana · Paper Three"));
    expect(html).toContain("Fay · 현재 소속"); // paper null = 도착이 현재 소속
  });

  it("논문 목록은 연도순·논문 링크", () => {
    const html = card(instMap(), "g");
    expect(html).toContain("논문 3편");
    const i1 = html.indexOf('href="/papers/p1?from=');
    const i2 = html.indexOf('href="/papers/p2?from=');
    const i3 = html.indexOf('href="/papers/p3?from=');
    expect(i1).toBeGreaterThan(-1);
    expect(i1).toBeLessThan(i2);
    expect(i2).toBeLessThan(i3);
  });

  it("연도 범위 — 범위 안 편수 줄 · 범위 안 근거 0인 행은 빠진다", () => {
    const html = card(instMap(), "g", [2020, 2021], [1, 0]); // 부모(Task 7)가 넘기는 범위 안 비율
    expect(html).toContain("범위 2020–2021 안 1편");
    expect(html).toContain("앵커 분포 · 범위 안");
    expect(html).toContain("Reasoning 100%");
    expect(html).not.toContain("Agents 25%");
    expect(html).toContain(">1편<"); // Meta AI 인용 3건 중 citing 연도 2021 하나
    expect(count(html, />←</g)).toBe(0); // OpenAI 인용(2023)은 범위 밖
    expect(html).not.toContain("Eli · "); // 이동 근거 p3(2024)·p5(2023) 모두 밖
    expect(html).not.toContain("Dana · ");
    expect(html).not.toContain("Fay · "); // 현재 소속 근거는 연도가 없다 — 좁힌 범위에서는 빠진다
    expect(html).toContain(">없음<");
  });

  it("저자 렌즈 — 공저 상위·저자 페이지 링크, 상위 기관 버튼 없음", () => {
    const html = card(authorMap(), "a");
    expect(html).toContain(">저자<");
    expect(html).toContain('href="/authors/alice?from=');
    expect(html).toContain("공저 상위 5");
    expect(html).toContain(">공저<");
    expect(html).toContain("Bob");
    expect(html).toContain(">2편<");
    expect(html).not.toContain("상위 기관");
  });

  it("포커스 뷰 버튼 — 중심이 아니면 \"이 노드 중심으로\", 중심이면 \"포커스 해제\"", () => {
    const off = card(instMap(), "g");
    expect(off).toContain(">이 노드 중심으로</button>");
    expect(off).not.toContain("포커스 해제");
    const on = card(instMap(), "g", undefined, undefined, true);
    expect(on).toContain(">포커스 해제</button>");
    expect(on).not.toContain("이 노드 중심으로");
    expect(card(authorMap(), "a")).toContain(">이 노드 중심으로</button>"); // 저자 렌즈에도
  });
});

describe("OthersCard", () => {
  it("그 외 N — 전체 목록(상한 없음·받은 순서 = 편수 desc → 이름 asc)·렌즈별 엔티티 페이지 링크", () => {
    const html = renderToStaticMarkup(<OthersCard others={others} lens="institution" onClose={noop} />);
    expect(html).toContain("그 외 7");
    expect(html).toContain(">기관<");
    for (const o of others.list) expect(html).toContain(`href="/institutions/${o.slug}?from=`);
    expect(count(html, />1편</g)).toBe(7);
    expect(html.indexOf(">KAIST<")).toBeLessThan(html.indexOf(">Tsinghua<"));
    expect(html).toContain("문턱을 낮추면 지도에 나타납니다");
    const author = renderToStaticMarkup(<OthersCard others={others} lens="author" onClose={noop} />);
    expect(author).toContain('href="/authors/ucl?from=');
    expect(author).toContain(">저자<");
  });
});
