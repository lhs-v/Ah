/**
 * 앵커 절 공용 부품(/tasks·/concepts — 2026-09-25 사용자 결정 · 목록 UX 정리 2026-10-01): 칩 줄·sticky 절 머리·
 * 절당 12행 + "모두 보기(N) →"·왼쪽 레일(필터만 — 좁으면 칩 줄로 접힌다)·열 머리 정렬(ListHead)·1편 포함 토글 URL.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  AnchorChipBar,
  AnchorRail,
  AnchorRailMain,
  AnchorSectionHead,
  ListHead,
  SORTS_WITHOUT_ANCHOR,
  anchorColumnLabel,
  anchorSectionLink,
  anchorSortKey,
  SectionRows,
  readSectionView,
  sectionHref,
  sortColumns,
  sortSectionRows,
  type AnchorChip,
  type SectionView,
} from "@/app/anchor-sections";
import { ANCHOR_HUES, RESIDUAL_ANCHOR } from "@/anchors/palette";
import { anchorStarStyle, anchorBarStyle } from "@/app/anchor-star";
import { anchorInks } from "@/graph/light-color";
import { NAV_BAR_H } from "@/app/nav-tabs";
import { ANCHOR_MAX, SECTION_ROW_LIMIT } from "@/anchors/vocab";
import { CONTENT_MAX_W, GAP, PAGE_PAD, RAIL_W, TWO_COL_MIN_W } from "@/app/home/home-scale";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const wrap = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

const chips: AnchorChip[] = [
  { key: "common", name: "공통", hue: RESIDUAL_ANCHOR.hue, count: 2, papers: 40 },
  { key: "a0", name: "Language Models", hue: ANCHOR_HUES[0], count: 5, papers: 30 },
  { key: "a1", name: "Vision", hue: ANCHOR_HUES[1], count: 0, papers: 0 },
  { key: RESIDUAL_ANCHOR.key, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue, count: 3, papers: 10 },
];
const v = (over: Partial<SectionView> = {}): SectionView => ({ anchor: null, sort: "papers", all: false, ...over });

/** 링크 하나(여는 <a ~ 닫는 </a>)를 href로 찾는다. */
const anchorTag = (html: string, href: string) => {
  const i = html.indexOf(`href="${href}"`);
  if (i < 0) return "";
  const start = html.lastIndexOf("<a", i);
  return html.slice(start, html.indexOf("</a>", i) + 4);
};
const sideOf = (html: string) => html.slice(html.indexOf('class="anchor-rail-side"'));

describe("readSectionView · sectionHref · sortSectionRows", () => {
  it("?anchor=(옛 area 호환)·?sort=recent·?all=1 — 기본값은 편수순·1편 접힘", () => {
    expect(readSectionView({})).toEqual({ anchor: null, sort: "papers", all: false });
    expect(readSectionView({ anchor: "a0", sort: "recent", all: "1" })).toEqual({ anchor: "a0", sort: "recent", all: true });
    expect(readSectionView({ area: "residual", sort: "bogus", all: "0" })).toEqual({ anchor: "residual", sort: "papers", all: false });
  });

  it("?sort=anchor — 기본 정렬 집합에서는 어느 화면에서든 읽는다 · 앵커 열 없는 목록(/tasks)은 편수순으로 떨군다", () => {
    expect(readSectionView({ sort: "anchor" }).sort).toBe("anchor");
    expect(readSectionView({ sort: "anchor", anchor: "residual" }).sort).toBe("anchor");
    expect(readSectionView({ sort: "anchor" }, SORTS_WITHOUT_ANCHOR).sort).toBe("papers");
    expect(readSectionView({ sort: "recent" }, SORTS_WITHOUT_ANCHOR).sort).toBe("recent");
  });

  it("sectionHref — sort=anchor는 전체·잔여로 가는 링크에서도 보존된다(집중도 정렬)", () => {
    expect(sectionHref("/concepts", v({ anchor: "a0", sort: "anchor" }), { anchor: null })).toBe("/concepts?sort=anchor");
    expect(sectionHref("/concepts", v({ sort: "anchor" }), { anchor: RESIDUAL_ANCHOR.key })).toBe(`/concepts?anchor=${RESIDUAL_ANCHOR.key}&sort=anchor`);
  });

  it("sectionHref — 바꾸는 키만 바꾸고 나머지 보존 · 기본값은 파라미터를 싣지 않는다", () => {
    expect(sectionHref("/concepts", v(), {})).toBe("/concepts");
    expect(sectionHref("/concepts", v({ sort: "recent", all: true }), { anchor: "a0" })).toBe("/concepts?anchor=a0&sort=recent&all=1");
    expect(sectionHref("/tasks", v({ anchor: "a0", all: true }), { sort: "recent" })).toBe("/tasks?anchor=a0&sort=recent&all=1");
    expect(sectionHref("/tasks", v({ anchor: "a0", sort: "recent" }), { anchor: null, sort: "papers" })).toBe("/tasks");
  });

  it("anchorSectionLink — 앵커 절 딥링크는 ?all=1을 싣는다(1편뿐인 항목도 접힘 줄이 아니라 행으로)", () => {
    expect(anchorSectionLink("/tasks", "a0")).toBe("/tasks?anchor=a0&all=1");
    expect(anchorSectionLink("/tasks", "a b")).toBe("/tasks?anchor=a+b&all=1");
  });

  it("편수 정렬 = 편수 내림 → 이름 · 연도 정렬 = 최근 게재 연도 내림(연도 없음은 끝) → 편수 → 이름", () => {
    const rows = [
      { n: "B", p: 3, y: 2020 },
      { n: "A", p: 3, y: 2024 },
      { n: "C", p: 5, y: null },
      { n: "D", p: 1, y: 2024 },
    ];
    const get = (r: (typeof rows)[number]) => ({ papers: r.p, year: r.y, name: r.n });
    expect(sortSectionRows(rows, "papers", get).map((r) => r.n)).toEqual(["C", "A", "B", "D"]);
    expect(sortSectionRows(rows, "recent", get).map((r) => r.n)).toEqual(["A", "D", "B", "C"]);
    expect(rows.map((r) => r.n)).toEqual(["B", "A", "C", "D"]); // 원본 불변
  });

  it("앵커 정렬 — 필터 앵커가 없으면 집중도(= max share) desc · 동률은 편수 desc → 이름(cmpStr) · 필터 앵커면 그 앵커 비율 desc", () => {
    const rows = [
      { n: "B", p: 2, s: [0.5, 0.2] },
      { n: "A", p: 2, s: [0.1, 0.5] },
      { n: "C", p: 9, s: [0.5, 0] },
      { n: "D", p: 4, s: [0.3, 0.6] },
      { n: "E", p: 7, s: [] as number[] },
    ];
    const get = (r: (typeof rows)[number]) => ({ papers: r.p, year: null, name: r.n, share: r.s });
    expect(anchorSortKey([0.2, 0.7, 0.1], null)).toBe(0.7);
    expect(anchorSortKey([0.2, 0.7, 0.1], 0)).toBe(0.2);
    expect(anchorSortKey([], null)).toBe(0);
    expect(anchorSortKey([], 1)).toBe(0);
    // 집중도: D 0.6 → C 0.5(9편) → A 0.5(2편, 이름) → B 0.5(2편) → E 0
    expect(sortSectionRows(rows, "anchor", get).map((r) => r.n)).toEqual(["D", "C", "A", "B", "E"]);
    // 앵커 0 비율: C·B 0.5 → D 0.3 → A 0.1 → E 0
    expect(sortSectionRows(rows, "anchor", get, 0).map((r) => r.n)).toEqual(["C", "B", "D", "A", "E"]);
    // share가 없는 행(get이 share를 안 주면)은 0 — 편수순과 같다
    expect(sortSectionRows(rows, "anchor", (r) => ({ papers: r.p, year: null, name: r.n })).map((r) => r.n)).toEqual(["C", "E", "D", "A", "B"]);
  });
});

describe("AnchorChipBar", () => {
  it("'전체'가 먼저 — 칩마다 이름·개수, 링크 = basePath 또는 ?anchor=<key>(정렬·1편 옵션 보존)", () => {
    const html = wrap(<AnchorChipBar basePath="/concepts" view={v({ sort: "recent" })} total={10} chips={chips} />);
    expect(html.indexOf("전체")).toBeLessThan(html.indexOf("공통"));
    expect(html.indexOf("공통")).toBeLessThan(html.indexOf("Language Models"));
    expect(html.indexOf("Language Models")).toBeLessThan(html.indexOf(">잔여<"));
    expect(anchorTag(html, "/concepts?sort=recent")).toContain(">10<");
    expect(anchorTag(html, "/concepts?anchor=a0&amp;sort=recent")).toContain(">5<");
    expect(html).toContain(`href="/concepts?anchor=${RESIDUAL_ANCHOR.key}&amp;sort=recent"`);
  });

  it("활성 칩 강조(앵커 색 배경·aria-current) · 전체 활성은 텍스트색 배경", () => {
    const html = wrap(<AnchorChipBar basePath="/tasks" view={v({ anchor: "a0" })} total={10} chips={chips} />);
    const active = anchorTag(html, "/tasks?anchor=a0");
    expect(active).toContain('aria-current="page"');
    expect(active).toContain(`background:${anchorInks(ANCHOR_HUES[0]).mid};box-shadow:${anchorBarStyle(ANCHOR_HUES[0]).boxShadow}`); // 활성 칩 = 앵커 빛(11-14 지도 별빛 통일)
    expect(anchorTag(html, "/tasks")).not.toContain("aria-current");
    const all = wrap(<AnchorChipBar basePath="/tasks" view={v()} total={10} chips={chips} />);
    expect(anchorTag(all, "/tasks")).toContain("background:var(--text)");
  });

  it("'전체' 칩 앞에 채움 없는 테두리 원(9px · 1px 글자색 currentColor — 활성 칩에서도 보인다 · 배경 투명 · 글자 가운데)", () => {
    const html = wrap(<AnchorChipBar basePath="/tasks" view={v({ anchor: "a0" })} total={10} chips={chips} />);
    const all = anchorTag(html, "/tasks");
    expect(all).toContain("border:1px solid currentColor");
    expect(all).toContain("vertical-align:middle");
    expect(all).toContain("width:9px;height:9px");
    expect(all).toContain("background:transparent");
  });

  it("0개 칩은 흐리게 — 링크는 유지", () => {
    const html = wrap(<AnchorChipBar basePath="/tasks" view={v()} total={10} chips={chips} />);
    expect(anchorTag(html, "/tasks?anchor=a1")).toContain("opacity:0.45");
    expect(anchorTag(html, "/tasks?anchor=a0")).not.toContain("opacity");
  });
});

describe("AnchorSectionHead", () => {
  it("색점·이름·meta + sticky(top = 전역 nav 높이) · 배경 var(--bg)", () => {
    const html = renderToStaticMarkup(<AnchorSectionHead hue={ANCHOR_HUES[2]} name="Agents" meta="개념 12 · 40편" />);
    expect(html).toContain(`background:${anchorStarStyle(ANCHOR_HUES[2], 9).background}`); // 색점 = 작은 별(지도 별과 같은 색)
    expect(html).toContain("Agents");
    expect(html).toContain("개념 12 · 40편");
    expect(html).toContain("position:sticky");
    expect(html).toContain(`top:${NAV_BAR_H}px`);
    expect(html).toContain("background:var(--bg)");
  });
});

describe("SectionRows", () => {
  const rowsOf = (n: number) => Array.from({ length: n }, (_, i) => `r${i + 1}`);
  const more = { href: "/concepts?anchor=a0&sort=recent", label: "Language Models 개념 20개 모두 보기" };
  const render = (n: number, withMore = true) =>
    wrap(<SectionRows rows={rowsOf(n)} more={withMore ? more : undefined} render={(r) => <div className="row">{r}</div>} />);

  it(`${SECTION_ROW_LIMIT}행까지는 그대로 — 모두 보기 링크 없음`, () => {
    const html = render(SECTION_ROW_LIMIT);
    expect(html.match(/class="row"/g)).toHaveLength(SECTION_ROW_LIMIT);
    expect(html).not.toContain("모두 보기");
  });

  it(`${SECTION_ROW_LIMIT + 1}행이면 앞 ${SECTION_ROW_LIMIT}행만 + 절 끝 "모두 보기 →" 링크(접힘 <details> 없음)`, () => {
    const html = render(SECTION_ROW_LIMIT + 1);
    expect(html.match(/class="row"/g)).toHaveLength(SECTION_ROW_LIMIT);
    expect(html).not.toContain(`>r${SECTION_ROW_LIMIT + 1}<`);
    expect(html).not.toContain("<details");
    expect(html).not.toContain("더 보기");
    expect(anchorTag(html, "/concepts?anchor=a0&amp;sort=recent")).toContain("Language Models 개념 20개 모두 보기 →");
  });

  it("more가 없으면 캡 없이 전부(앵커 필터 화면·절 없는 목록)", () => {
    const html = render(SECTION_ROW_LIMIT + 5, false);
    expect(html.match(/class="row"/g)).toHaveLength(SECTION_ROW_LIMIT + 5);
    expect(html).not.toContain("모두 보기");
    expect(html).not.toContain("<details");
  });
});

describe("ListHead · sortColumns", () => {
  const anchors = [{ id: "a0", name: "Language Models" }, { id: "a1", name: "Vision" }];
  const head = (view: SectionView, allToggle = false, semantic = false, last: { label: string; align?: "right" } = { label: "대표" }) => {
    const c = sortColumns(view, anchors);
    return wrap(
      <ListHead
        basePath="/concepts"
        view={view}
        columns="minmax(0, 1fr) 40px 72px 76px minmax(0, 1fr)"
        padding="0 0 0 17px"
        cells={[{ label: "이름" }, c.papers, c.anchor, c.year, last]}
        allToggle={allToggle}
        semantic={semantic}
      />,
    );
  };

  it("표 밖(semantic 아님) — role·aria-sort 없이 현재 정렬 링크에 aria-current · 표 안(semantic)이면 row·columnheader·aria-sort", () => {
    const plain = head(v());
    expect(plain).not.toContain("role=");
    expect(plain).not.toContain("aria-sort");
    expect(plain.match(/aria-current="true"/g)).toHaveLength(1);
    expect(anchorTag(plain, "/concepts")).toContain('aria-current="true"');
    const table = head(v(), false, true);
    expect(table).toContain('role="row"');
    expect(table.match(/role="columnheader"/g)).toHaveLength(5);
    expect(table.match(/aria-sort="descending"/g)).toHaveLength(1);
    expect(table).toMatch(/aria-sort="descending"[^>]*><a[^>]*>▼ 편수/);
  });

  it("편수·앵커·연도 열 머리는 정렬 링크(?sort=) — 기본 편수에 ▼ · 다른 파라미터(anchor·all) 보존", () => {
    const html = head(v({ anchor: "a0", all: true }));
    expect(anchorTag(html, "/concepts?anchor=a0&amp;all=1")).toContain("▼ 편수");
    expect(anchorTag(html, "/concepts?anchor=a0&amp;sort=anchor&amp;all=1")).toContain("Language Models 비율");
    expect(anchorTag(html, "/concepts?anchor=a0&amp;sort=recent&amp;all=1")).toContain("연도");
    expect(html).toMatch(/aria-current="true"[^>]*>▼ 편수/);
    expect(html.match(/▼/g)).toHaveLength(1);
  });

  it("현재 정렬 열에 ▼ — 연도 열 머리 title = 링크된 논문의 최근 게재 연도 · '최근 사용순' 문구 없음", () => {
    const html = head(v({ sort: "recent" }));
    expect(html).toMatch(/title="링크된 논문의 최근 게재 연도"[^>]*><a[^>]*aria-current="true"[^>]*>▼ 연도/);
    expect(html).not.toContain("최근 사용순");
    expect(html).not.toContain("앵커 비율순");
  });

  it("앵커 열 머리 — 필터 앵커가 있으면 '{앵커명} 비율', 전체·공통·잔여·모르는 키면 '앵커 집중도' · 어느 화면에서든 링크(활성)", () => {
    expect(anchorColumnLabel(v({ anchor: "a1" }), anchors)).toBe("Vision 비율");
    expect(anchorColumnLabel(v(), anchors)).toBe("앵커 집중도");
    expect(anchorColumnLabel(v({ anchor: "common" }), anchors)).toBe("앵커 집중도");
    expect(anchorColumnLabel(v({ anchor: RESIDUAL_ANCHOR.key }), anchors)).toBe("앵커 집중도");
    const all = head(v({ sort: "anchor" }));
    expect(anchorTag(all, "/concepts?sort=anchor")).toContain("▼ 앵커 집중도");
    expect(all).not.toContain("aria-disabled");
    // 72px 칸 — 말줄임(겹치지 않게), 전체 문구는 title
    const a0 = head(v({ anchor: "a0" }));
    expect(a0).toMatch(/title="Language Models 비율 — 이 앵커 비율\(링크된 논문 전체 기준\)"[^>]*white-space:nowrap;overflow:hidden;text-overflow:ellipsis/);
    const res = head(v({ anchor: RESIDUAL_ANCHOR.key }));
    expect(anchorTag(res, `/concepts?anchor=${RESIDUAL_ANCHOR.key}&amp;sort=anchor`)).toContain("앵커 집중도");
  });

  it("'1편 포함' 토글(?all=1, 켜짐 = aria-current)은 allToggle일 때만 — 정렬·앵커 보존", () => {
    expect(head(v())).not.toContain("1편 포함");
    const off = head(v({ anchor: "a0", sort: "recent" }), true);
    expect(anchorTag(off, "/concepts?anchor=a0&amp;sort=recent&amp;all=1")).toContain("☐ 1편 포함");
    expect(anchorTag(off, "/concepts?anchor=a0&amp;sort=recent&amp;all=1")).not.toContain("aria-current");
    expect(off).not.toContain("aria-pressed");
    const on = head(v({ anchor: "a0", sort: "recent", all: true }), true);
    expect(anchorTag(on, "/concepts?anchor=a0&amp;sort=recent")).toContain("☑ 1편 포함");
    expect(anchorTag(on, "/concepts?anchor=a0&amp;sort=recent")).toContain('aria-current="true"');
  });

  it("토글이 선 마지막 칸 — 왼쪽 정렬 칸은 [라벨, 토글] wrap · 오른쪽 정렬 칸은 [토글, 라벨] wrap-reverse(라벨이 행처럼 오른쪽, 좁으면 토글이 아래)", () => {
    const left = head(v(), true);
    expect(left).toMatch(/flex-wrap:wrap;justify-content:space-between[^>]*>대표<a[^>]*>☐ 1편 포함/);
    const right = head(v(), true, false, { label: "대표", align: "right" });
    expect(right).toMatch(/text-align:right;display:flex;flex-wrap:wrap-reverse;justify-content:flex-end[^>]*><a[^>]*>☐ 1편 포함<\/a>대표</);
  });

  it("sticky가 아니다(절 머리와 겹치지 않게)", () => {
    expect(head(v())).not.toContain("position:sticky");
  });
});

describe("AnchorRail", () => {
  const STATS = [{ label: "개념", value: 10 }, { label: "2편 이상", value: 4 }];
  const render = (view: SectionView, anchorCount = 2, stats: readonly { label: string; value: number | string }[] = STATS) =>
    wrap(
      <AnchorRailMain>
        <AnchorRail basePath="/concepts" view={view} total={10} totalPapers={80} chips={chips} anchorCount={anchorCount} stats={stats}>
          <p>CONTENT</p>
        </AnchorRail>
      </AnchorRailMain>,
    );

  it("AnchorRailMain — 페이지가 폭 CSS를 싣는다(레일이 없는 빈 상태에서도 앱 공통 CONTENT_MAX_W 하나 — 넓은 화면도 같은 폭 안에서 레일을 나눈다)", () => {
    const html = renderToStaticMarkup(<AnchorRailMain><p>아직 없습니다</p></AnchorRailMain>);
    expect(html).toMatch(/^<main class="anchor-rail-main"/);
    expect(html).toContain(`.anchor-rail-main { max-width: ${CONTENT_MAX_W}px; }`);
    expect(html).toContain(`padding:${PAGE_PAD}px`);
    // 10-07 통일 전의 값(900 · ≥1200에서 1164)이 남아 있지 않다 — 폭은 미디어 쿼리 안에서 다시 적지 않는다.
    expect(html.match(/max-width: \d+px/g)).toEqual([`max-width: ${CONTENT_MAX_W}px`]);
    expect(html).not.toContain("900px");
    expect(html).not.toContain("1164px");
    expect(html).not.toContain("1200px");
    expect(html).toContain("아직 없습니다");
  });

  it("넓은 화면 격자(RAIL_W 240 | 1fr · 간격 GAP.column 32 · sticky 레일 top = nav + PAGE_PAD)와 좁은 화면 칩 줄 폴백이 분기 TWO_COL_MIN_W 하나로 갈린다", () => {
    const html = render(v());
    expect(html).toContain(`@media (min-width: ${TWO_COL_MIN_W}px)`);
    expect(html).not.toContain("1200px");
    expect(html).toContain(`grid-template-columns: ${RAIL_W}px minmax(0, 1fr); column-gap: ${GAP.column}px;`);
    expect(html).toContain(`top: ${NAV_BAR_H + PAGE_PAD}px; max-height: calc(100vh - ${NAV_BAR_H + PAGE_PAD * 2}px)`);
    expect(html).toContain('class="anchor-rail-narrow"');
    expect(html).toContain('class="anchor-rail-side"');
    expect(html).toContain("CONTENT");
    // 좁은 화면: 요약 한 줄 + 칩 줄
    const narrow = html.slice(html.indexOf('class="anchor-rail-narrow"'), html.indexOf('class="anchor-rail-side"'));
    expect(narrow).toContain("개념 10 · 2편 이상 4");
    expect(narrow).toContain('href="/concepts?anchor=a0"');
  });

  it("레일 행 — 색점·이름·개수·60×4 논문 비율 바(절 편수/전체 편수, 앵커 색) · 활성 = 현재 ?anchor=", () => {
    const side = sideOf(render(v({ anchor: "a0" })));
    const row = anchorTag(side, "/concepts?anchor=a0");
    expect(row).toContain("Language Models");
    expect(row).toContain('aria-current="page"');
    expect(row).toContain("width:60px");
    expect(row).toContain("height:4px");
    expect(row).toContain(`width:37.5%;border-radius:2px;background:${anchorInks(ANCHOR_HUES[0]).mid}`); // 30/80 · 막대 = 앵커 빛
    expect(anchorTag(side, `/concepts?anchor=${RESIDUAL_ANCHOR.key}`)).toContain(`width:12.5%;border-radius:2px;background:${anchorInks(RESIDUAL_ANCHOR.hue).mid}`);
    expect(anchorTag(side, "/concepts?anchor=a1")).toContain("opacity:0.45");
    expect(side.indexOf("전체")).toBeLessThan(side.indexOf("Language Models"));
  });

  it("레일 = 필터만 — 정렬 링크·'1편 항목 포함'이 레일과 좁은 폭 줄 어디에도 없다", () => {
    const html = render(v({ anchor: "a0", sort: "recent", all: true }));
    expect(html).not.toContain("편수순");
    expect(html).not.toContain("최근 사용순");
    expect(html).not.toContain("앵커 비율순");
    expect(html).not.toContain("1편 항목 포함");
    expect(html).not.toContain("aria-pressed");
    expect(sideOf(html)).not.toContain(">보기<");
    // 앵커 행 링크는 현재 정렬·1편 옵션을 싣는다
    expect(sideOf(html)).toContain('href="/concepts?sort=recent&amp;all=1"');
  });

  it("레일 '전체' 행 앞에 채움 없는 테두리 원(다른 행 색점과 같은 9px)", () => {
    const side = sideOf(render(v({ anchor: "a0" })));
    const all = anchorTag(side, "/concepts");
    expect(all).toContain("전체");
    expect(all).toContain("border:1px solid var(--muted)"); // 레일(배경 없음)은 muted 테두리
    expect(all).toContain("width:9px;height:9px");
    expect(all).toContain("background:transparent");
    expect(anchorTag(side, "/concepts?anchor=a0")).not.toContain("border:1px solid var(--muted)");
  });

  const MANAGE = "/anchors?from=%2Fconcepts%3Fanchor%3Da0";

  it("레일 머리줄 — '앵커 N/6'(N = anchorCount · 상한 ANCHOR_MAX) + 작은 [관리] 버튼(/anchors, ?from=현재 주소, aria-label 앵커 관리, 24px)", () => {
    const side = sideOf(render(v({ anchor: "a0" })));
    expect(side).toContain(`앵커 2/${ANCHOR_MAX}`);
    expect(ANCHOR_MAX).toBe(6);
    // 머리줄은 앵커 행(nav)보다 위
    expect(side.indexOf("앵커 2/6")).toBeLessThan(side.indexOf('aria-label="앵커 절"'));
    const btn = anchorTag(side, MANAGE);
    expect(btn).toContain('aria-label="앵커 관리"');
    expect(btn).toContain(">관리<");
    expect(btn).toContain("height:24px");
    expect(btn).toContain("background:var(--surface)");
    expect(btn).toContain("border:1px solid var(--border)");
    expect(btn).toContain("color:var(--text)");
    expect(btn).not.toContain("accent-teal"); // 앵커가 있으면 강조 없음
  });

  it("옛 글자 링크 '앵커 관리 →'는 어디에도 없다(레일 맨 아래 · 좁은 폭 옵션 줄 모두 제거)", () => {
    const html = render(v({ anchor: "a0" }));
    expect(html).not.toContain("앵커 관리 →");
    expect(html).not.toContain("지도 범례에서 순서·색 바꾸기");
  });

  it("요약 = 2열 숫자 타일 — 숫자(FS[1] 17·600·text — 4묶음, 옛 16) 위, 라벨(FS_BADGE 11·muted) 아래, surface·border·radius 6·padding 6px 8px · '요약' 소제목 유지", () => {
    const side = sideOf(render(v({ anchor: "a0" })));
    expect(side).toContain("요약");
    expect(side).toContain("display:grid;grid-template-columns:1fr 1fr;gap:6px");
    expect(side).toContain('<div style="font-size:17px;font-weight:600;color:var(--text)">10</div><div style="font-size:11px;color:var(--muted)">개념</div>');
    expect(side).toContain('<div style="font-size:17px;font-weight:600;color:var(--text)">4</div><div style="font-size:11px;color:var(--muted)">2편 이상</div>');
    expect(side).toContain("background:var(--surface);border:1px solid var(--border);border-radius:6px;padding:6px 8px");
  });

  it("타일이 홀수면 마지막 타일은 한 칸(span 없음) · 문자열 값도 그대로", () => {
    const side = sideOf(render(v(), 2, [{ label: "논문", value: 80 }, { label: "개념", value: 10 }, { label: "공통", value: "3" }]));
    expect(side.match(/font-size:17px;font-weight:600/g)).toHaveLength(3);
    expect(side).not.toContain("grid-column");
    expect(side).toContain(">3</div>");
  });

  it("좁은 폭 — 요약 한 줄('라벨 값 · …') 유지 + 칩 줄 오른쪽 끝에 같은 [관리] 버튼", () => {
    const html = render(v({ anchor: "a0" }));
    const narrow = html.slice(html.indexOf('class="anchor-rail-narrow"'), html.indexOf("CONTENT"));
    expect(narrow).toContain("개념 10 · 2편 이상 4");
    const btn = anchorTag(narrow, MANAGE);
    expect(btn).toContain('aria-label="앵커 관리"');
    expect(btn).toContain(">관리<");
    expect(btn).toContain("height:24px");
    // 칩 줄(nav) 뒤에 온다 = 오른쪽 끝
    expect(narrow.indexOf('href="/concepts?anchor=a0"')).toBeLessThan(narrow.indexOf(btn));
  });

  it("앵커 0개 — 머리줄 '앵커 0/6' + [관리] 강조(accent-teal 테두리) + 타일 아래 안내 한 줄 · 앵커가 있으면 안내 없음", () => {
    const side = sideOf(render(v(), 0));
    expect(side).toContain("앵커 0/6");
    const btn = anchorTag(side, "/anchors?from=%2Fconcepts");
    expect(btn).toContain("border:1px solid var(--accent-teal)");
    expect(side).toContain("앵커를 지정하면 절이 생깁니다");
    expect(side.indexOf("앵커를 지정하면 절이 생깁니다")).toBeGreaterThan(side.lastIndexOf(">개념</div>"));
    const narrow0 = render(v(), 0);
    expect(anchorTag(narrow0.slice(narrow0.indexOf('class="anchor-rail-narrow"'), narrow0.indexOf("CONTENT")), "/anchors?from=%2Fconcepts")).toContain("accent-teal");
    expect(sideOf(render(v()))).not.toContain("앵커를 지정하면 절이 생깁니다");
  });
});
