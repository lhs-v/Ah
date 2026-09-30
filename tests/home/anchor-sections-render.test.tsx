/**
 * 앵커 절 공용 부품(/tasks·/concepts — 2026-09-25 사용자 결정): 칩 줄·sticky 절 머리·절당 12행 + "더 보기 N ▸"·
 * 왼쪽 레일(넓은 화면 1200px 이상 — 좁으면 칩 줄로 접힌다)·보기 옵션(정렬·1편 포함) URL.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  AnchorChipBar,
  AnchorRail,
  AnchorRailMain,
  AnchorSectionHead,
  anchorSectionLink,
  SectionRows,
  readSectionView,
  sectionHref,
  sortSectionRows,
  type AnchorChip,
  type SectionView,
} from "@/app/anchor-sections";
import { ANCHOR_HUES, RESIDUAL_ANCHOR } from "@/anchors/palette";
import { NAV_BAR_H } from "@/app/nav-tabs";
import { MAIN_W, RAIL_GAP, RAIL_W, SECTION_ROW_LIMIT } from "@/anchors/vocab";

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

  it("편수순 = 편수 내림 → 이름 · 최근 사용순 = 최근 연도 내림(연도 없음은 끝) → 편수 → 이름", () => {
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
    expect(active).toContain(`background:${ANCHOR_HUES[0]}`);
    expect(anchorTag(html, "/tasks")).not.toContain("aria-current");
    const all = wrap(<AnchorChipBar basePath="/tasks" view={v()} total={10} chips={chips} />);
    expect(anchorTag(all, "/tasks")).toContain("background:var(--text)");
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
    expect(html).toContain(`background:${ANCHOR_HUES[2]}`);
    expect(html).toContain("Agents");
    expect(html).toContain("개념 12 · 40편");
    expect(html).toContain("position:sticky");
    expect(html).toContain(`top:${NAV_BAR_H}px`);
    expect(html).toContain("background:var(--bg)");
  });
});

describe("SectionRows", () => {
  const rowsOf = (n: number) => Array.from({ length: n }, (_, i) => `r${i + 1}`);
  const render = (n: number) =>
    renderToStaticMarkup(<SectionRows rows={rowsOf(n)} render={(r) => <div className="row">{r}</div>} />);

  it(`${SECTION_ROW_LIMIT}행까지는 그대로 — 접힘 없음`, () => {
    const html = render(SECTION_ROW_LIMIT);
    expect(html.match(/class="row"/g)).toHaveLength(SECTION_ROW_LIMIT);
    expect(html).not.toContain("<details");
    expect(html).not.toContain("더 보기");
  });

  it(`${SECTION_ROW_LIMIT + 1}행이면 앞 ${SECTION_ROW_LIMIT}행 + <details> "더 보기 1 ▸" 안에 나머지`, () => {
    const html = render(SECTION_ROW_LIMIT + 1);
    expect(html.match(/class="row"/g)).toHaveLength(SECTION_ROW_LIMIT + 1);
    expect(html).toContain("더 보기 1 ▸");
    // WebKit 기본 삼각형 숨김 규칙을 부품이 직접 싣는다(레일 밖에서도)
    expect(html).toContain(".anchor-rows-more > summary::-webkit-details-marker { display: none; }");
    expect(html).toContain("list-style:none");
    const folded = html.slice(html.indexOf("<details"));
    expect(folded).toContain(`>r${SECTION_ROW_LIMIT + 1}<`);
    expect(folded).not.toContain(`>r${SECTION_ROW_LIMIT}<`);
  });

  it("limit을 넘기면 그 수로 자른다 — '더 보기 N'", () => {
    const html = renderToStaticMarkup(<SectionRows rows={rowsOf(5)} limit={2} render={(r) => <i>{r}</i>} />);
    expect(html).toContain("더 보기 3 ▸");
  });
});

describe("AnchorRail", () => {
  const render = (view: SectionView) =>
    wrap(
      <AnchorRailMain>
        <AnchorRail basePath="/concepts" view={view} total={10} totalPapers={80} chips={chips} summary={["개념 10", "2편 이상 4"]}>
          <p>CONTENT</p>
        </AnchorRail>
      </AnchorRailMain>,
    );

  it("AnchorRailMain — 페이지가 폭 CSS를 싣는다(레일이 없는 빈 상태에서도 MAIN_W 유지 · 넓은 화면은 레일만큼 더)", () => {
    const html = renderToStaticMarkup(<AnchorRailMain><p>아직 없습니다</p></AnchorRailMain>);
    expect(html).toMatch(/^<main class="anchor-rail-main"/);
    expect(html).toContain(`.anchor-rail-main { max-width: ${MAIN_W}px; }`);
    expect(html).toContain(`max-width: ${MAIN_W + RAIL_W + RAIL_GAP * 2}px;`);
    expect(html).toContain("아직 없습니다");
  });

  it("넓은 화면 격자(240px 1fr · sticky 레일 top = nav + 12)와 좁은 화면 칩 줄 폴백이 CSS 미디어 쿼리 하나로 갈린다", () => {
    const html = render(v());
    expect(html).toContain("@media (min-width: 1200px)");
    expect(html).toContain(`grid-template-columns: ${RAIL_W}px minmax(0, 1fr)`);
    expect(html).toContain(`top: ${NAV_BAR_H + RAIL_GAP}px`);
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
    expect(row).toContain(`width:37.5%;background:${ANCHOR_HUES[0]}`); // 30/80
    expect(anchorTag(side, `/concepts?anchor=${RESIDUAL_ANCHOR.key}`)).toContain(`width:12.5%;background:${RESIDUAL_ANCHOR.hue}`);
    expect(anchorTag(side, "/concepts?anchor=a1")).toContain("opacity:0.45");
    expect(side.indexOf("전체")).toBeLessThan(side.indexOf("Language Models"));
  });

  it("보기 옵션 — 편수순 | 최근 사용순 · '1편 항목 포함' 토글이 ?anchor=를 보존한다", () => {
    const side = sideOf(render(v({ anchor: "a0" })));
    expect(anchorTag(side, "/concepts?anchor=a0&amp;sort=recent")).toContain("최근 사용순");
    expect(anchorTag(side, "/concepts?anchor=a0&amp;all=1")).toContain("1편 항목 포함");
    expect(anchorTag(side, "/concepts?anchor=a0&amp;all=1")).toContain('aria-pressed="false"');
    expect(side).not.toContain('role="switch"');
    const onSide = sideOf(render(v({ anchor: "a0", sort: "recent", all: true })));
    expect(anchorTag(onSide, "/concepts?anchor=a0&amp;all=1")).toContain("편수순");
    expect(anchorTag(onSide, "/concepts?anchor=a0&amp;sort=recent")).toContain("1편 항목 포함"); // 끄기 링크
    expect(anchorTag(onSide, "/concepts?anchor=a0&amp;sort=recent")).toContain('aria-pressed="true"');
  });

  it("요약 숫자는 레일로 · 앵커 관리 링크(/anchors, ?from=현재 주소) — 좁은 폭 옵션 줄에도", () => {
    const html = render(v({ anchor: "a0" }));
    const side = sideOf(html);
    expect(side).toContain("개념 10");
    expect(side).toContain("2편 이상 4");
    expect(anchorTag(side, "/anchors?from=%2Fconcepts%3Fanchor%3Da0")).toContain("앵커 관리 →");
    expect(html).not.toContain("지도 범례에서 순서·색 바꾸기");
    const narrow = html.slice(html.indexOf('class="anchor-rail-narrow"'), html.indexOf("CONTENT"));
    expect(anchorTag(narrow, "/anchors?from=%2Fconcepts%3Fanchor%3Da0")).toContain("앵커 관리 →");
  });
});
