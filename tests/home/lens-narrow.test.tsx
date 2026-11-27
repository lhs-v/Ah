/**
 * 렌즈 목록의 좁은 칸(2026-11-26 — 사용자 "말하지 않은 부분에서도 그럼 해당하는 부분이 있을 수도 있고"): 460에서 개념 이름이 79px만 받아
 * "Large lang…"·기관 이름이 116px로 잘렸다(막대·연도가 자리를 먹었다). 넓은 칸은 표 그대로, 600 아래 칸은 이름 칸을 넓히고 덜 중요한 칸을 접는다.
 * 규칙은 anchor-sections.tsx lensRow 한 자리 — 열 머리(ListHead)와 줄이 같은 값을 쓴다(칸 순서가 같으니 같이 접힌다).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { ListHead, lensRow, sortColumns, type SectionView } from "@/app/anchor-sections";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const read = (...p: string[]) => fs.readFileSync(path.join(process.cwd(), "src", ...p), "utf8");

describe("lensRow — 넓은 칸 표 / 좁은 칸 접기의 한 자리", () => {
  it("좁은 칸 꼴이 없으면 표 그대로(--lens-cols만)", () => {
    expect(lensRow("1fr 40px")).toEqual({ className: "lens-row", style: { "--lens-cols": "1fr 40px" } });
  });
  it("좁은 칸 꼴 — --lens-cols-n과 접을 칸(1부터 센 순서)마다 lens-hN", () => {
    expect(lensRow("1fr 40px 72px 76px 2fr", { cols: "1.6fr 40px 1fr", hide: [3, 4] })).toEqual({
      className: "lens-row lens-h3 lens-h4",
      style: { "--lens-cols": "1fr 40px 72px 76px 2fr", "--lens-cols-n": "1.6fr 40px 1fr" },
    });
  });
  it("ListHead도 같은 꼴을 싣는다(narrow) — 칸 순서가 같으니 열 머리 칸도 같이 접힌다", () => {
    const view: SectionView = { anchor: null, sort: "papers", all: false };
    const c = sortColumns(view, []);
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <ListHead basePath="/concepts" view={view} columns="1fr 40px 72px 76px 2fr" narrow={{ cols: "1.6fr 40px 1fr", hide: [3, 4] }}
          padding="0" cells={[{ label: "이름" }, c.papers, c.anchor, c.year, { label: "대표 논문" }]} />
      </AppRouterContext.Provider>,
    );
    expect(html).toContain('class="lens-row lens-h3 lens-h4"');
    expect(html).toContain("--lens-cols:1fr 40px 72px 76px 2fr;--lens-cols-n:1.6fr 40px 1fr");
  });
});

describe("다섯 목록이 쓴다 — 이름이 잘리던 곳(개념·분야·벤치마크·기관·출처)", () => {
  it.each([
    ["concepts/concept-list-body.tsx", "[3, 4]"],
    ["tasks/task-list-body.tsx", "[3]"],
    ["benchmarks/benchmark-list-body.tsx", "[4, 5]"],
    ["institutions/institution-list-body.tsx", "[4, 5]"],
    // 출처(2026-11-27 Reflow 훑기): 412 이하에서 줄이 437px로 고정돼 페이지가 넘쳤다 — 앵커 막대·연도·유형·하중 공급을 접고 이름·편수·보기.
    ["venues/venue-list-body.tsx", "[4, 5, 6, 7]"],
  ])("%s — .lens-rows로 감싸고(개념·분야는 그 파일, 벤치마크·기관은 anchor-dist.tsx의 표 칸) 줄·열 머리가 같은 NARROW(접는 칸 %s)", (file, hide) => {
    const src = read("app", file);
    const wrapper = file.startsWith("concepts") || file.startsWith("tasks") ? src : read("app", "anchor-dist.tsx");
    expect(wrapper).toContain('className="lens-rows"');
    expect(src).toMatch(new RegExp(`const NARROW: LensNarrow = \\{ cols: "[^"]+", hide: \\${hide.replace("]", "\\]")} \\};`));
    expect(src).toMatch(/lensRow\((ROW_COLUMNS|COLUMNS), NARROW\)/);
    expect(src).toContain("narrow={NARROW}");
    expect(src).not.toMatch(/gridTemplateColumns: (ROW_COLUMNS|COLUMNS)/);
  });
  it("CSS — 칸 질의 · 600 아래에서 --lens-cols-n · lens-hN 칸 접기", () => {
    const css = read("app", "globals.css");
    expect(css).toContain(".lens-rows { container-type: inline-size; }");
    expect(css).toContain(".lens-row { display: grid; grid-template-columns: var(--lens-cols); }");
    expect(css).toMatch(/@container \(max-width: 599px\) \{\n  \.lens-row \{ grid-template-columns: var\(--lens-cols-n, var\(--lens-cols\)\); \}/);
    for (const n of [2, 3, 4, 5, 6, 7]) expect(css).toContain(`.lens-row.lens-h${n} > :nth-child(${n})`);
    // 인라인 display(ShareBar의 flex)를 이겨야 접힌다 — 없으면 막대가 남고 마지막 칸이 다음 줄로 밀린다(2026-11-26 실화면).
    expect(css).toContain(":nth-child(7) { display: none !important; }");
  });
});
