/**
 * /concepts 목록 본문(앵커 절 + 밀도 있는 행) — 공통 절·절 헤더·행 요소·1편 접힘 줄·?anchor= 필터·앵커 0 안내·큐레이터 제안 배지.
 * page.tsx는 async라 본문을 동기 컴포넌트로 내렸고(ConceptWiki와 같은 판단) 여기가 그 경계다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { ConceptListBody } from "@/app/concepts/concept-list-body";
import type { ConceptAnchorRow, ConceptsByAnchor } from "@/classify/lens-queries";
import type { SectionView } from "@/app/anchor-sections";
import { SECTION_ROW_LIMIT } from "@/anchors/vocab";
import { ANCHOR_HUES, RESIDUAL_ANCHOR } from "@/anchors/palette";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;

const row = (over: Partial<ConceptAnchorRow> & Pick<ConceptAnchorRow, "slug" | "name">): ConceptAnchorRow => ({
  methodId: over.slug, paperCount: 1, anchorShare: [1, 0], anchorId: "a0", years: null, common: false, topPaper: null, ...over,
});

const data: ConceptsByAnchor = {
  anchors: [{ id: "a0", name: "Language Models", hue: ANCHOR_HUES[0] }, { id: "a1", name: "Vision", hue: ANCHOR_HUES[1] }],
  sections: [
    {
      key: "common", kind: "common", anchorId: null, name: "공통 개념", hue: RESIDUAL_ANCHOR.hue, conceptCount: 1, paperCount: 40, singleCount: 0,
      concepts: [
        row({ slug: "transformer", name: "Transformer", paperCount: 40, common: true, anchorShare: [0.5, 0.3], years: [2017, 2025], topPaper: { id: "p-tf", title: "Latest Transformer Paper", year: 2025 } }),
      ],
    },
    {
      key: "a0", kind: "anchor", anchorId: "a0", name: "Language Models", hue: ANCHOR_HUES[0], conceptCount: 3, paperCount: 6, singleCount: 1,
      concepts: [
        row({ slug: "attention", name: "Attention", paperCount: 3, anchorShare: [2 / 3, 1 / 3], years: [2019, 2025], topPaper: { id: "p-top", title: "Attention Is All You Need", year: 2025 } }),
        row({ slug: "rope", name: "RoPE", paperCount: 2, years: [2021, 2021], topPaper: { id: "p-rope", title: "RoFormer", year: 2021 } }),
        row({ slug: "dropout", name: "Dropout", paperCount: 1 }),
      ],
    },
    {
      key: RESIDUAL_ANCHOR.key, kind: "residual", anchorId: null, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue, conceptCount: 2, paperCount: 2, singleCount: 2,
      concepts: [
        row({ slug: "lone-a", name: "Lone A", anchorId: null, anchorShare: [0, 0] }),
        row({ slug: "lone-b", name: "Lone B", anchorId: null, anchorShare: [0, 0] }),
      ],
    },
  ],
  summary: { total: 6, multi: 3, common: 1, anchored: 3, residual: 2, papers: 44 },
};

const render = (d: ConceptsByAnchor, anchorFilter: string | null = null, proposalCount = 0, over: Partial<SectionView> = {}) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <ConceptListBody data={d} view={{ anchor: anchorFilter, sort: "papers", all: false, ...over }} proposalCount={proposalCount} />
    </AppRouterContext.Provider>,
  );
/** 절 본문만(레일·칩 줄 제외) — 칩 이름이 절 순서 단언을 흐리지 않게. */
const bodyOf = (html: string) => html.slice(html.indexOf("<section"), html.indexOf('class="anchor-rail-side"'));

describe("ConceptListBody", () => {
  it("절 헤더 — 색점·앵커 이름·'개념 N · M편', 잔여 절은 꼬리", () => {
    const html = render(data);
    expect(html).toContain("Language Models");
    expect(html).toContain("개념 3 · 6편");
    expect(html).toContain(`background:${ANCHOR_HUES[0]}`);
    expect(html).toContain("개념 2 · 2편");
    expect(html.indexOf("Language Models")).toBeLessThan(html.indexOf(`>${RESIDUAL_ANCHOR.name}<`));
  });

  it("공통 절이 맨 앞 — 회색 점·'서재의 30% 이상에 쓰인 개념' · 행은 앵커 비율 바를 그대로 · ?anchor=common이면 그 절만", () => {
    const html = bodyOf(render(data));
    expect(html).toContain("공통 개념");
    expect(html).toContain("개념 1 · 40편 — 서재의 30% 이상에 쓰인 개념");
    expect(html.indexOf("공통 개념")).toBeLessThan(html.indexOf("Language Models"));
    expect(html).toContain('href="/concepts/transformer"');
    expect(html).toMatch(/Transformer.*width:72px/s);
    expect(html).not.toMatch(/Language Models.*서재의 30% 이상/s); // 설명은 공통 절 헤더에만
    const only = render(data, "common");
    expect(only).toContain("Transformer");
    expect(only).not.toContain("Attention Is All You Need");
    expect(only).not.toContain("Lone A");
  });

  it("행 — 이름 링크·편수·앵커 비율 바·연도 범위(한 해면 그 해)·대표 논문 링크 · 1편 개념은 행이 아니다", () => {
    const html = render(data);
    expect(html).toContain('href="/concepts/attention"');
    expect(html).toContain("3편");
    expect(html).toContain("2019–2025");
    expect(html).toContain(">2021<");
    expect(html).not.toContain("2021–2021");
    expect(html).toContain('href="/papers/p-top?from=%2Fconcepts"'); // nav-back 규약(withFrom)
    expect(html).toContain("Attention Is All You Need");
    expect(html).toContain("width:72px");
    expect(html).toContain(`background:${ANCHOR_HUES[1]}`); // Attention의 Vision 1/3 구간
    expect(html).not.toContain("이 논문에서만");
    expect(html).not.toContain("only=single");
  });

  it("절 끝 1편 개념은 <details>로 접힌다 — 펼치면 이름 링크", () => {
    const html = render(data);
    expect(html).toContain("<details");
    expect(html).toContain("1편 개념 1개");
    expect(html).toContain("1편 개념 2개");
    expect(html).toMatch(/<details[^>]*>.*href="\/concepts\/dropout"/s);
    expect(html).toContain('href="/concepts/lone-b"');
  });

  it("요약 — 개념 전체·2편 이상·공통·앵커 있음·잔여(레일 + 좁은 화면 한 줄)", () => {
    const html = render(data);
    expect(html).toContain("개념 6 · 2편 이상 3 · 공통 1 · 앵커 3 · 잔여 2");
    expect(html).toContain("2편 이상 3");
    expect(html).toContain("앵커 3");
    expect(html).toContain("잔여 2");
  });

  it("?anchor= 필터면 그 절만 + '전체' 칩 · 모르는 값이면 안내(칩 줄은 남는다 — 되돌아갈 길)", () => {
    const only = render(data, "a0");
    expect(only).toContain("개념 3 · 6편");
    expect(only).toContain('href="/papers/p-top?from=%2Fconcepts%3Fanchor%3Da0"'); // ← 가 같은 절로 돌아온다
    expect(only).not.toContain("Lone A");
    expect(only).toContain('href="/concepts"');
    const res = render(data, RESIDUAL_ANCHOR.key);
    expect(res).toContain("Lone A");
    expect(res).not.toContain("Attention Is All You Need");
    const nope = render(data, "nope");
    expect(nope).toContain("해당 앵커에 개념이 없습니다");
    expect(nope).toContain('href="/concepts?anchor=a0"');
    expect(nope).not.toContain("전체 보기");
  });

  it("앵커 0이면 잔여 절 하나 + 안내 한 줄 · 개념 0이면 빈 안내", () => {
    const noAnchors: ConceptsByAnchor = { ...data, anchors: [], sections: [data.sections[2]], summary: { total: 2, multi: 0, common: 0, anchored: 0, residual: 2, papers: 2 } };
    const html = render(noAnchors);
    expect(html).toContain("앵커를 지정하면 절이 생깁니다");
    expect(html).toContain("Lone A");
    expect(render(data)).not.toContain("앵커를 지정하면 절이 생깁니다");
    expect(render({ anchors: [], sections: [], summary: { total: 0, multi: 0, common: 0, anchored: 0, residual: 0, papers: 0 } })).toContain("아직 개념이 없습니다");
  });

  it("칩 = 전체 → 공통 → 앵커(position 순 — 개념 0인 앵커는 흐리게) → 잔여 · 개수 = 절의 개념 수", () => {
    const html = render(data);
    const chip = (href: string) => {
      const i = html.indexOf(`href="${href}"`);
      return html.slice(html.lastIndexOf("<a", i), html.indexOf("</a>", i));
    };
    expect(chip("/concepts?anchor=common")).toContain(">1<");
    expect(chip("/concepts?anchor=a0")).toContain(">3<");
    expect(chip("/concepts?anchor=a1")).toContain("opacity:0.45"); // Vision — 절 없음
    expect(chip(`/concepts?anchor=${RESIDUAL_ANCHOR.key}`)).toContain(">2<");
    expect(html).toContain("position:sticky"); // 절 머리
  });

  it("?sort=recent — 최근 연도 내림(편수순과 순서가 뒤집힌다) · 1편 접힘 줄은 그대로", () => {
    const sec = data.sections[1];
    const d: ConceptsByAnchor = {
      ...data,
      sections: [{ ...sec, concepts: [
        row({ slug: "old-big", name: "Old Big", paperCount: 5, years: [2016, 2018] }),
        row({ slug: "new-small", name: "New Small", paperCount: 2, years: [2020, 2025] }),
        row({ slug: "dropout", name: "Dropout", paperCount: 1 }),
      ] }],
    };
    const byPapers = bodyOf(render(d));
    expect(byPapers.indexOf("Old Big")).toBeLessThan(byPapers.indexOf("New Small"));
    const recent = bodyOf(render(d, null, 0, { sort: "recent" }));
    expect(recent.indexOf("New Small")).toBeLessThan(recent.indexOf("Old Big"));
    expect(recent).toContain("1편 개념 1개");
  });

  it("?all=1 — 1편 개념도 행으로(접힘 줄 없음) · 절당 12행을 넘으면 '더 보기 N ▸'", () => {
    const all = bodyOf(render(data, null, 0, { all: true }));
    expect(all).not.toContain("1편 개념");
    expect(all).toMatch(/href="\/concepts\/dropout"[^>]*>Dropout<\/a><span[^>]*>1편</);
    const many: ConceptsByAnchor = {
      ...data,
      sections: [{ ...data.sections[1], concepts: Array.from({ length: SECTION_ROW_LIMIT + 2 }, (_, i) => row({ slug: `c${i}`, name: `C${i}`, paperCount: 2 })) }],
    };
    expect(bodyOf(render(many))).toContain("더 보기 2 ▸");
  });

  it("제안 수가 0보다 크면 잡 관리(/status/jobs — 제안 카드의 거처)로 가는 배지가 선다(0이면 없다)", () => {
    expect(render(data, null, 3)).toContain("큐레이터 제안 3");
    expect(render(data, null, 3)).toContain('href="/status/jobs"');
    expect(render(data, null, 0)).not.toContain("큐레이터 제안");
  });
});
