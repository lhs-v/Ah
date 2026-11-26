/**
 * 서재 목록(클라 — 2026-11-26): 첫 그림은 주소의 질의(서버가 libraryQuery로 검증해 initial로)대로 거르고 정렬한다 — 바로 가기(?anchor=·?sort=·?venue=·?q=)가
 * 서버 그림부터 맞는다. 칩·정렬·출처·검색 전환은 서버를 부르지 않는다(viewRows + replaceState — 정적 렌더로는 못 잡는다, jsdom 없음).
 * 행 = 옛 서버 행과 같은 모양(제목·인용수 / 앵커 별·이름·메타 줄·표지들 / 요약·✎·읽기 %) · 행 링크의 from = 지금 질의의 서재 주소(복귀 시 필터 보존 — W2-1).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import LibraryList from "@/app/library/library-list";
import type { LibraryQuery, LibraryRow } from "@/app/library/library-view";
import { BIBLIO_ONLY } from "@/papers/no-pdf";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const row = (id: string, over: Partial<LibraryRow> = {}): LibraryRow => ({
  id, title: `Title ${id}`, citations: null, date: null, addedAt: 0, anchor: "residual", venueSlug: null, venueText: null,
  first: null, authors: 0, org: null, summary: null, highlights: 0, stars: 0, models: 0, comet: false, metaBadge: null, noPdf: null,
  status: "ready", queueState: null, mapStatus: "active", ...over,
});
const ROWS = [
  row("00000000-0000-4000-8000-00000000000a", { title: "Alpha Paper", anchor: "a1", citations: 5, addedAt: 3, venueSlug: "neurips", venueText: "NeurIPS 2017", first: "Ann Lee", authors: 3 }),
  row("00000000-0000-4000-8000-00000000000b", { title: "Beta Paper", anchor: "a2", citations: 50, addedAt: 2 }),
  row("00000000-0000-4000-8000-00000000000c", { title: "Gamma Paper", anchor: "a1", citations: 500, addedAt: 1, noPdf: "본문(PDF) 없음 — 공개 PDF 없음(11월 25일 확인)" }),
];
const CHIPS = [{ key: "a1", name: "Reasoning", hue: "#6f9dff" }, { key: "a2", name: "Agents", hue: "#ff9d6f" }];
const VENUES = [{ slug: "neurips", shortName: "NeurIPS", n: 1 }, { slug: "none", shortName: "미게재", n: 2 }];
const Q = (over: Partial<LibraryQuery> = {}): LibraryQuery => ({ sort: "added", q: "", anchor: null, venue: null, ...over });
const render = (initial: LibraryQuery, rows: LibraryRow[] = ROWS) => renderToStaticMarkup(
  <AppRouterContext.Provider value={routerStub}>
    <LibraryList rows={rows} chips={CHIPS} venueOptions={VENUES} emptyHint={null} initial={initial} intro={<p>INTRO-SLOT</p>} />
  </AppRouterContext.Provider>,
);

describe("서재 목록 — 첫 그림 = 주소의 질의", () => {
  it("질의 없음 — 전부, 최신 추가순 · 논문 N편 · 안내 자리", () => {
    const html = render(Q());
    const at = (t: string) => html.indexOf(t);
    expect(at("Alpha Paper")).toBeGreaterThan(-1);
    expect(at("Alpha Paper")).toBeLessThan(at("Beta Paper"));
    expect(at("Beta Paper")).toBeLessThan(at("Gamma Paper"));
    expect(html).toContain("논문 3편");
    expect(html).toContain("INTRO-SLOT");
  });

  it("?anchor= — 그 앵커 행만 · 행 링크의 from에 지금 질의", () => {
    const html = render(Q({ anchor: "a1" }));
    expect(html).toContain("Alpha Paper");
    expect(html).toContain("Gamma Paper");
    expect(html).not.toContain("Beta Paper");
    expect(html).toContain(`href="/papers/00000000-0000-4000-8000-00000000000a?from=%2Flibrary%3Fanchor%3Da1"`);
  });

  it("?sort=citations — 인용수 내림차순", () => {
    const html = render(Q({ sort: "citations" }));
    expect(html.indexOf("Gamma Paper")).toBeLessThan(html.indexOf("Beta Paper"));
    expect(html.indexOf("Beta Paper")).toBeLessThan(html.indexOf("Alpha Paper"));
  });

  it("?venue= — 그 출처 행만 · 이 출처를 지도에서 → (from 포함)", () => {
    const html = render(Q({ venue: "neurips" }));
    expect(html).toContain("Alpha Paper");
    expect(html).not.toContain("Beta Paper");
    expect(html).toContain(`href="/graph?venue=neurips&amp;from=%2Flibrary%3Fvenue%3Dneurips"`);
    expect(html).toContain("이 출처를 지도에서 →");
  });

  it("?q= — 제목·1저자 검색", () => {
    const html = render(Q({ q: "ann lee" }));
    expect(html).toContain("Alpha Paper");
    expect(html).not.toContain("Gamma Paper");
  });

  it("행 — 앵커 이름 · 메타 줄 · 서지만 있는 논문 표지(속이 빈 별 · title = 까닭)", () => {
    const html = render(Q());
    expect(html).toContain("Reasoning");
    expect(html).toContain("Ann Lee");
    expect(html).toContain("NeurIPS 2017");
    expect(html).toContain(BIBLIO_ONLY);
    expect(html).toContain(`title="본문(PDF) 없음 — 공개 PDF 없음(11월 25일 확인)"`);
    expect(html).toContain("background:transparent"); // hollow 별
  });

  it("빈 상태 — 거른 결과 없음 · 논문 없음", () => {
    expect(render(Q({ q: "zzz" }))).toContain("조건에 맞는 논문이 없습니다.");
    expect(render(Q(), [])).toContain("아직 논문이 없습니다.");
  });
});

describe("배선(소스 구조) — 전환은 서버를 부르지 않는다", () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");
  it("서재 페이지는 papers 전 칸을 읽지 않는다 · 재료는 loadLibrary 한 번", () => {
    const src = read("src/app/library/page.tsx");
    expect(src).not.toMatch(/select\(\)\s*\.from\(papers\)/);
    expect(src).toContain("await loadLibrary(db)");
    expect(src).toContain("libraryQuery(sp, readAnchorParam(sp))");
  });
  it("필터 바는 라우터로 이동하지 않는다(onChange) · 목록이 viewRows로 거르고 주소만 replaceState", () => {
    expect(read("src/app/library-filters.tsx")).not.toContain("router.replace");
    const list = read("src/app/library/library-list.tsx");
    expect(list).toContain("viewRows(");
    expect(list).toContain("window.history.replaceState(");
    expect(list).toContain("libraryPath(");
  });
});
