/** 엔티티 지도 범례 정적 렌더(엔티티 지도 T8 · 스펙 §4) — 상태는 부모가 들고 범례는 표시·콜백만(fetch·router 없음). */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EntityMapLegend } from "@/app/graph/entity-map-legend";
import { emptyState } from "@/app/graph/entity-map-ui";
import type { EntityMap, EntityNode } from "@/entity-map/types";

const noop = () => {};
const anchors = [
  { id: "a1", name: "Reasoning", hue: "#6f9dff" },
  { id: "a2", name: "Agents", hue: "#5ecb8a" },
];
const base = {
  lens: "institution" as const,
  layout: "time" as const,
  layers: { cite: true, dotted: true },
  hull: false,
  collapse: true,
  minPapers: 2,
  range: [2019, 2024] as [number, number],
  years: { min: 2019, max: 2024, histogram: { 2019: 1, 2020: 2, 2021: 4, 2023: 3, 2024: 1 } as Record<number, number> },
  anchors,
  others: { count: 12, list: [{ name: "KAIST", slug: "kaist", papers: 1 }, { name: "Tsinghua", slug: "tsinghua", papers: 1 }] }, // 범례는 count만 읽는다
  shown: 7,
  total: 19,
  onLens: noop, onLayout: noop, onLayer: noop, onHull: noop, onCollapse: noop, onMin: noop, onRange: noop, onRangeEnd: noop, onOthers: noop,
};
type Over = Partial<Omit<typeof base, "lens" | "layout">> & { lens?: "institution" | "author"; layout?: "time" | "force"; notice?: string | null };
const render = (over: Over = {}) => renderToStaticMarkup(<EntityMapLegend {...base} {...over} />);
const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");

/** emptyState 입력용 최소 지도 — 노드 수·앵커 수만 바꾼다. */
function mapWith(nodeCount: number, anchorCount: number): EntityMap {
  const nodes: EntityNode[] = Array.from({ length: nodeCount }, (_, i) => ({
    id: `n${i}`, kind: "institution", slug: `inst-${i}`, name: `Inst ${i}`,
    papers: 2, fractional: 1, paperIds: [`p${i}`], years: [2021], medianYear: 2021, span: [2021, 2021],
    anchorShare: anchorCount > 0 ? [1, ...Array<number>(anchorCount - 1).fill(0)] : [],
    dominant: anchorCount > 0 ? 0 : null, parentId: null, hullGroup: null, selfCites: 0, inLoad: 0, outLoad: 0, citedBy: 0, citeRelations: [],
  }));
  const papers: EntityMap["papers"] = {};
  for (let i = 0; i < nodeCount; i++) papers[`p${i}`] = { title: `Paper ${i}`, year: 2021, slug: `paper-${i}`, anchorIdx: anchorCount > 0 ? 0 : null };
  return {
    lens: "institution", collapsed: true, nodes, edges: [], others: { count: 0, list: [] },
    years: { min: 2019, max: 2024, histogram: { 2021: nodeCount } }, anchors: anchors.slice(0, anchorCount), papers,
    layouts: { time: {}, force: {} }, hulls: [],
  };
}

describe("EntityMapLegend", () => {
  it("렌즈·배치 세그먼트 — 선택된 쪽만 aria-pressed=true", () => {
    const html = render();
    expect(html).toMatch(/aria-pressed="true"[^>]*>기관<\/button>/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>저자<\/button>/);
    expect(html).toMatch(/aria-pressed="true"[^>]*>시간축<\/button>/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>관계<\/button>/);
    const author = render({ lens: "author", layout: "force" });
    expect(author).toMatch(/aria-pressed="true"[^>]*>저자<\/button>/);
    expect(author).toMatch(/aria-pressed="true"[^>]*>관계<\/button>/);
  });

  it("점선 레이어 라벨은 렌즈별(기관=이동·저자=공저) · 기관은 상위 접기, 저자는 껍질 토글", () => {
    const inst = render({ layers: { cite: true, dotted: false } });
    expect(inst).toMatch(/aria-pressed="true"[^>]*>인용<\/button>/);
    expect(inst).toMatch(/aria-pressed="false"[^>]*>이동<\/button>/);
    expect(inst).toContain("상위 기관 접기 켜짐");
    expect(inst).not.toContain("껍질");
    const author = render({ lens: "author", layout: "force", hull: true });
    expect(author).toMatch(/aria-pressed="true"[^>]*>공저<\/button>/);
    expect(author).toContain("껍질(현재 소속 기관) 켜짐");
    expect(author).not.toContain("상위 기관 접기");
    // 시간축에서는 껍질을 그리지 않는다 — 토글은 보이되 안내 title
    expect(render({ lens: "author", layout: "time" })).toContain('title="관계 배치에서만 그립니다"');
  });

  it("정의·주의문 — 인용 흐름 정의는 항상, 중심 주의문은 관계 배치, 축 설명은 시간축", () => {
    const time = render();
    expect(time).toContain("인용 흐름 = load 인용 편수");
    expect(time).toContain("가로 = 중앙값 연도");
    expect(time).not.toContain("위치의 중심은 중요도가 아닙니다");
    const force = render({ layout: "force" });
    expect(force).toContain("인용 흐름 = load 인용 편수");
    expect(force).toContain("위치의 중심은 중요도가 아닙니다");
  });

  it("문턱·표시 N / 전체 M·그 외 K·히스토그램·연도 범위", () => {
    const html = render();
    expect(html).toContain("문턱 2편 이상");
    expect(html).toContain("표시 7 / 전체 19");
    expect(html).toContain("그 외 12");
    expect(html).toContain('title="2021년 4편"');
    expect(html).toContain('title="2022년 0편"'); // 빈 해도 막대 자리(높이 0)
    expect(html).toContain("연도 2019–2024 · 전체");
    expect(html).not.toContain(">전체 연도<");
    const narrow = render({ range: [2020, 2021] });
    expect(narrow).toContain("연도 2020–2021");
    expect(narrow).toContain(">전체 연도<");
    expect(narrow).toContain('aria-label="시작 연도"');
    expect(narrow).toContain('aria-label="끝 연도"');
  });

  it("앵커 색 목록(읽기 전용) + 잔여", () => {
    const html = render();
    expect(html).toContain("Reasoning");
    expect(html).toContain("background:#6f9dff");
    expect(html).toContain("Agents");
    expect(html).toContain("잔여");
    expect(html).toContain("background:#6b7280");
    expect(html).toContain("채움 = 주 앵커 · 바깥 고리 = 앵커 비율");
    expect(html).not.toContain(">내리기<"); // 순서·내리기는 논문 지도 앵커 범례 몫
  });

  it("빈 상태 3종 — emptyState 문구를 그대로 보인다(노드 < 3 · 범위 안 0 · 앵커 0)", () => {
    const few = emptyState(mapWith(2, 2), 2);
    const none = emptyState(mapWith(5, 2), 0);
    const noAnchor = emptyState(mapWith(5, 0), 5);
    expect(few).toContain("문턱");
    expect(none).toContain("범위");
    expect(noAnchor).toContain("앵커를 지정하면 세로축이 생깁니다");
    for (const n of [few, none, noAnchor]) {
      expect(n).not.toBeNull();
      expect(render({ notice: n })).toContain(`role="status"`);
      expect(render({ notice: n })).toContain(esc(n!));
    }
    expect(render({ notice: null })).not.toContain(`role="status"`);
  });
});
