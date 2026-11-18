/**
 * 앵커 분포 레일(2단계) — /benchmarks·/authors·/institutions·/venues 본문 정적 렌더.
 * 칩 = 전체·앵커(position 순)·잔여, 개수 = 주 앵커가 그 칩인 항목 수 · ?anchor= 필터 · 열 머리 정렬(?sort=papers|anchor|recent —
 * 앵커 열은 필터 앵커면 그 비율, 아니면 집중도 = 주 앵커 비율) · 행 막대·색점·연도 · 캡 없이 전부.
 * page.tsx는 async라 동기 본문 컴포넌트가 테스트 경계다(concept-list-render와 같은 판단).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";
import { ANCHOR_DIST_SORTS, anchorDistChips, anchorDistRows, type DistAnchor, type DistKey } from "@/app/anchor-dist";
import { readSectionView, type SectionView } from "@/app/anchor-sections";
import { BenchmarkListBody } from "@/app/benchmarks/benchmark-list-body";
import { ProfileAuthorTable } from "@/app/authors/profile-author-table";
import { TopAuthorsSection } from "@/app/authors/top-authors-section";
import type { TopAuthorRow } from "@/graph/top-authors";
import { InstitutionListBody, InstitutionListManage } from "@/app/institutions/institution-list-body";
import { VenueListBody } from "@/app/venues/venue-list-body";
import type { AuthorListItem, BenchmarkListItem, InstitutionListItem } from "@/classify/lens-queries";
import type { VenueLensRow } from "@/insights/venue-lens";
import { NONE_SLUG } from "@/insights/venue-constants";
import { ANCHOR_HUES, RESIDUAL_ANCHOR } from "@/anchors/palette";
import { SECTION_ROW_LIMIT } from "@/anchors/vocab";

/** href가 정확히 그것인 링크 중 글자가 text로 시작하는 것이 있는가 — 칩 줄의 같은 href 링크와 열 머리 링크를 가른다. */
const linkTo = (html: string, href: string, text: string) => {
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`href="${esc(href)}"[^>]*>${esc(text)}`).test(html);
};

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const wrap = (el: ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
const V = (over: Partial<SectionView> = {}): SectionView => ({ anchor: null, sort: "papers", all: false, ...over });

const anchors: DistAnchor[] = [
  { id: "a0", name: "Alpha", hue: ANCHOR_HUES[0] },
  { id: "a1", name: "Beta", hue: ANCHOR_HUES[1] },
];
const R = RESIDUAL_ANCHOR.key;
/** 링크 논문 n편 id — 로더처럼 paperIds.length = 링크 편수(rowShare 분모). anchored 기본 = 분포가 있으면 전부. */
const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);
const dist = (n: number, anchorShare: number[], anchored?: number) => ({ paperIds: ids(n), anchorShare, anchored: anchored ?? (anchorShare.length ? n : 0) });

/** 좁은 폭 칩 줄의 개수 — `<a href="{base}?anchor=key" …>이름<span …>N</span>`. */
const chipCount = (html: string, base: string, key: string, name: string) => {
  const m = html.match(new RegExp(`href="${base.replace("/", "\\/")}\\?anchor=${key}"[^>]*>${name}<span[^>]*>(\\d+)</span>`));
  return m ? Number(m[1]) : null;
};
/** 레일 본문(칩 줄·레일 aside 제외 전 구간) — 행 순서 단언용. */
const bodyOf = (html: string) => html.slice(html.indexOf('aria-label="앵커 절" style="display:flex;gap:6px'), html.indexOf('class="anchor-rail-side"'));
const order = (html: string, names: string[]) => names.map((n) => bodyOf(html).indexOf(`>${n}<`));

describe("anchorDistChips · anchorDistRows(순수)", () => {
  type T = DistKey;
  const items: T[] = [
    { name: "x", papers: 4, year: 2020, anchorShare: [0.75, 0.25], dominantKey: "a0" },
    { name: "y", papers: 2, year: 2024, anchorShare: [0.5, 0.5], dominantKey: "a0" },
    { name: "z", papers: 3, year: 2022, anchorShare: [0, 1], dominantKey: "a1" },
    { name: "w", papers: 1, year: null, anchorShare: [], dominantKey: R },
    { name: "n", papers: 9, year: 2025, anchorShare: [], dominantKey: null }, // 분포 밖(미게재)
  ];
  const id = (t: T) => t;
  it("칩 = 앵커 순 → 잔여 · 개수 = 주 앵커 항목 수 · 편수 합 · 분모는 분포 항목만 · 전체는 전 항목", () => {
    const r = anchorDistChips(items, anchors, id);
    expect(r.chips.map((c) => [c.key, c.count, c.papers])).toEqual([["a0", 2, 6], ["a1", 1, 3], [R, 1, 1]]);
    expect(r.total).toBe(5);
    expect(r.totalPapers).toBe(10);
  });
  it("필터 · 앵커 정렬(필터 앵커면 그 share desc · 전체면 집중도 = max share desc → 편수 → 이름)", () => {
    expect(anchorDistRows(items, V({ anchor: "a0" }), anchors, id).map((t) => t.name)).toEqual(["x", "y"]);
    expect(anchorDistRows(items, V({ anchor: "a0", sort: "anchor" }), anchors, id).map((t) => t.name)).toEqual(["x", "y"]);
    expect(anchorDistRows(items, V({ anchor: "a1", sort: "anchor" }), anchors, id).map((t) => t.name)).toEqual(["z"]);
    expect(anchorDistRows(items, V({ sort: "anchor" }), anchors, id).map((t) => t.name)).toEqual(["z", "x", "y", "n", "w"]);
    expect(anchorDistRows(items, V({ anchor: R, sort: "anchor" }), anchors, id).map((t) => t.name)).toEqual(["w"]);
    expect(anchorDistRows(items, V({ sort: "recent" }), anchors, id).map((t) => t.name)).toEqual(["n", "y", "z", "x", "w"]);
    expect(anchorDistRows(items, V({ anchor: R }), anchors, id).map((t) => t.name)).toEqual(["w"]);
  });
  it("readSectionView(ANCHOR_DIST_SORTS)는 sort=anchor를 필터 없이도 읽는다", () => {
    expect(readSectionView({ sort: "anchor", anchor: "a1" }, ANCHOR_DIST_SORTS)).toEqual({ anchor: "a1", sort: "anchor", all: false });
    expect(readSectionView({ sort: "anchor" }, ANCHOR_DIST_SORTS).sort).toBe("anchor");
  });
});

// ── /benchmarks ──────────────────────────────────────────────────────────────
const bm = (slug: string, count: number, anchorShare: number[], dominantKey: string | null, lastYear: number | null = 2024): BenchmarkListItem => ({
  benchmarkId: slug, slug, name: slug.toUpperCase(), count, topTitle: `${slug} top`, ...dist(count, anchorShare), dominantKey, lastYear,
});
// zero = 0편(로더가 dominantKey null) · lone = 1편 전부 잔여
const bms = [bm("mmlu", 5, [0.6, 0.4], "a0"), bm("gsm", 3, [0.9, 0.1], "a0"), bm("coco", 4, [0, 1], "a1"), bm("lone", 1, [], R), bm("zero", 0, [], null, null)];

describe("BenchmarkListBody", () => {
  it("칩 개수 = 주 앵커 항목 수 · 행에 막대(aria-label)·색점·연도 · 열 머리 정렬(앵커 집중도 — 필터 없이도 링크)", () => {
    const html = wrap(<BenchmarkListBody list={bms} anchors={anchors} view={V()} />);
    expect(chipCount(html, "/benchmarks", "a0", "Alpha")).toBe(2);
    expect(chipCount(html, "/benchmarks", "a1", "Beta")).toBe(1);
    expect(chipCount(html, "/benchmarks", R, RESIDUAL_ANCHOR.name)).toBe(1); // lone만 — 0편 zero는 분포 밖
    expect(html).toContain('aria-label="Alpha 60% · Beta 40%"');
    expect(html).toContain('data-dominant="a1"');
    expect(html).not.toContain('aria-disabled="true"');
    expect(html).not.toContain("앵커 비율순");
    expect(html).not.toContain("최근 사용순");
    expect(linkTo(html, "/benchmarks", "▼ 편수")).toBe(true);
    expect(linkTo(html, "/benchmarks?sort=anchor", "앵커 집중도")).toBe(true);
    expect(linkTo(html, "/benchmarks?sort=recent", "연도")).toBe(true);
    expect(html).toContain('title="링크된 논문의 최근 게재 연도"');
    expect(bodyOf(html)).toContain(">2024<"); // 연도 칸
    expect(html).not.toContain("1편 포함"); // ?all 토글은 /tasks·/concepts만
    expect(order(html, ["MMLU", "COCO", "GSM", "LONE", "ZERO"]).every((v, i, a) => i === 0 || a[i - 1] < v)).toBe(true);
    expect(html).toContain('role="img"'); // ShareBar
  });
  it("?sort=anchor(필터 없음) — 집중도(주 앵커 비율, 링크 전체 기준) desc: COCO 1 → GSM 0.9 → MMLU 0.6 → LONE·ZERO 0(편수순)", () => {
    const html = wrap(<BenchmarkListBody list={bms} anchors={anchors} view={V({ sort: "anchor" })} />);
    expect(order(html, ["COCO", "GSM", "MMLU", "LONE", "ZERO"]).every((v, i, a) => v > -1 && (i === 0 || a[i - 1] < v))).toBe(true);
    expect(linkTo(html, "/benchmarks?sort=anchor", "▼ 앵커 집중도")).toBe(true);
    expect(html).toMatch(/aria-current="true"[^>]*>▼ 앵커 집중도/);
    expect(html).not.toContain("aria-sort"); // 표 밖 목록 — role·aria-sort 없음
    expect(html).not.toContain('role="columnheader"');
  });
  it("0편 벤치마크 — 전체에만 서고 막대 칸은 '—', 잔여 필터에는 없다", () => {
    const all = wrap(<BenchmarkListBody list={[bm("zero", 0, [], null, null)]} anchors={anchors} view={V()} />);
    expect(bodyOf(all)).toContain(">ZERO<");
    expect(all).not.toContain('role="img"');
    expect(bodyOf(all)).toContain(">—<");
    const res = wrap(<BenchmarkListBody list={bms} anchors={anchors} view={V({ anchor: R })} />);
    expect(bodyOf(res)).toContain(">LONE<");
    expect(bodyOf(res)).not.toContain(">ZERO<");
  });
  it("sort=anchor는 어느 필터에서든 활성 — 잔여·모르는 키면 '▼ 앵커 집중도' · 칩 링크는 sort=anchor를 보존", () => {
    const res = wrap(<BenchmarkListBody list={bms} anchors={anchors} view={V({ anchor: R, sort: "anchor" })} />);
    expect(res).toContain("▼ 앵커 집중도");
    const a0 = wrap(<BenchmarkListBody list={bms} anchors={anchors} view={V({ anchor: "a0", sort: "anchor" })} />);
    expect(a0).toContain('href="/benchmarks?anchor=residual&amp;sort=anchor"');
    expect(a0).toContain('href="/benchmarks?sort=anchor"');
    expect(a0).toContain('href="/benchmarks?anchor=a1&amp;sort=anchor"');
    const unknown = wrap(<BenchmarkListBody list={bms} anchors={anchors} view={V({ anchor: "gone", sort: "anchor" })} />);
    expect(unknown).not.toContain("▼ 편수");
  });
  it("?anchor=a0&sort=anchor — Alpha 주 앵커만, '▼ Alpha 비율' desc(GSM 0.9 → MMLU 0.6)", () => {
    const html = wrap(<BenchmarkListBody list={bms} anchors={anchors} view={V({ anchor: "a0", sort: "anchor" })} />);
    const [gsm, mmlu] = order(html, ["GSM", "MMLU"]);
    expect(gsm).toBeGreaterThan(-1);
    expect(gsm).toBeLessThan(mmlu);
    expect(bodyOf(html)).not.toContain(">COCO<");
    expect(linkTo(html, "/benchmarks?anchor=a0&amp;sort=anchor", "▼ Alpha 비율")).toBe(true);
  });
  it("캡 없음 — 12행을 넘어도 목록 전체가 행으로(더 보기·모두 보기 없음)", () => {
    const many = Array.from({ length: SECTION_ROW_LIMIT + 3 }, (_, i) => bm(`b${String(i).padStart(2, "0")}`, 20 - i, [1, 0], "a0"));
    const html = wrap(<BenchmarkListBody list={many} anchors={anchors} view={V()} />);
    expect(html).not.toContain("더 보기");
    expect(html).not.toContain("모두 보기");
    expect(html).not.toContain("<details");
    expect(bodyOf(html)).toContain(`>B${SECTION_ROW_LIMIT + 2}<`);
    expect(bodyOf(html).match(/href="\/benchmarks\/b\d\d"/g)).toHaveLength(SECTION_ROW_LIMIT + 3);
  });
});

// ── /authors ─────────────────────────────────────────────────────────────────
const au = (slug: string, n: number, anchorShare: number[], dominantKey: string, anchored?: number): AuthorListItem => ({
  authorId: slug, slug, name: slug.toUpperCase(), libraryPaperCount: n, hIndex: null, identityVerdict: null, verifyAttempts: 0,
  lastReviewedAt: null, refreshRequestedAt: null, ...dist(n, anchorShare, anchored), dominantKey, lastYear: 2024,
});
const aus = [au("ann", 9, [0.7, 0.3], "a0"), au("ben", 6, [0.2, 0.8], "a1"), au("cid", 4, [0.4, 0.6], "a1"), au("dee", 3, [], R)];

describe("ProfileAuthorTable(/authors 레일 목록)", () => {
  it("칩 개수 · 머리 줄 '앵커' 칸 · 막대 · 이름 링크 ?from=지금 보기", () => {
    const html = wrap(<ProfileAuthorTable rows={aus} anchors={anchors} view={V({ anchor: "a1" })} />);
    expect(chipCount(html, "/authors", "a1", "Beta")).toBe(2);
    expect(chipCount(html, "/authors", "a0", "Alpha")).toBe(1);
    expect(bodyOf(html)).not.toContain(">ANN<");
    expect(html).toContain('aria-label="Alpha 20% · Beta 80%"');
    expect(html).toContain(`href="/authors/ben?from=${encodeURIComponent("/authors?anchor=a1")}"`);
  });
  it("?anchor=a1&sort=anchor — Beta 비율 desc(BEN 0.8 → CID 0.6 — 편수는 CID가 많아도)", () => {
    const html = wrap(<ProfileAuthorTable rows={[au("cid", 10, [0.4, 0.6], "a1"), aus[1]]} anchors={anchors} view={V({ anchor: "a1", sort: "anchor" })} />);
    const [ben, cid] = order(html, ["BEN", "CID"]);
    expect(ben).toBeLessThan(cid);
  });
  it("앵커 열 정렬은 링크 논문 전체 기준(rowShare) — 1/20편 저자가 9/10편 저자 위에 서지 않는다 · 막대에 잔여 회색 구간", () => {
    const few = au("few", 20, [0, 1], "a1", 1); // 앵커 있는 논문 1편(Beta) — 행 비율 Beta 5%
    const many = au("many", 10, [0.1, 0.9], "a1"); // Beta 90%
    const html = wrap(<ProfileAuthorTable rows={[few, many]} anchors={anchors} view={V({ anchor: "a1", sort: "anchor" })} />);
    const [m, f] = order(html, ["MANY", "FEW"]);
    expect(m).toBeGreaterThan(-1);
    expect(m).toBeLessThan(f);
    expect(html).toContain('aria-label="Beta 5% · 잔여 95%"');
    // 필터 없이 집중도 정렬도 같은 분모 — MANY 0.9 → FEW 0.05
    const all = wrap(<ProfileAuthorTable rows={[few, many]} anchors={anchors} view={V({ sort: "anchor" })} />);
    const [m2, f2] = order(all, ["MANY", "FEW"]);
    expect(m2).toBeGreaterThan(-1);
    expect(m2).toBeLessThan(f2);
  });
  it("캡 없음 — 12명을 넘어도 전부 행으로", () => {
    const many = Array.from({ length: SECTION_ROW_LIMIT + 2 }, (_, i) => au(`x${String(i).padStart(2, "0")}`, 30 - i, [1, 0], "a0"));
    const html = wrap(<ProfileAuthorTable rows={many} anchors={anchors} view={V()} />);
    expect(html.match(/role="row"/g)).toHaveLength(SECTION_ROW_LIMIT + 3);
    expect(html).not.toContain("더 보기");
  });
  it("grid 행 접근성 — role table·row·columnheader(정렬 열은 aria-sort)·cell · 칸 = 점·이름·편수·앵커·연도·h·정체성·갱신", () => {
    const html = wrap(<ProfileAuthorTable rows={aus} anchors={anchors} view={V()} />);
    expect(html).toContain('role="table" aria-label="프로필 저자"');
    expect(html.match(/role="columnheader"/g)).toHaveLength(8);
    expect(html.match(/aria-sort="descending"/g)).toHaveLength(1);
    expect(html.match(/role="row"/g)).toHaveLength(aus.length + 1);
    expect(html.match(/role="cell"/g)).toHaveLength(aus.length * 8);
    const head = html.slice(html.indexOf('role="table"'), html.indexOf('role="cell"'));
    expect(["이름", "편수", "앵커 집중도", "연도", ">h<", "정체성", "마지막 갱신"].map((x) => head.indexOf(x)).every((v, i, a) => v > -1 && (i === 0 || a[i - 1] < v))).toBe(true);
  });
  it("표 구조가 온전하다 — table의 자식은 row뿐 · row의 자식은 columnheader|cell뿐 · '주 앵커' 칸도 이름이 있다(title만인 빈 칸 아님)", () => {
    const html = wrap(<ProfileAuthorTable rows={aus} anchors={anchors} view={V()} />);
    const table = html.slice(html.indexOf('<div role="table"'));
    // 정적 마크업을 얕게 걷는다: 열린 태그마다 깊이를 세어 table 직계·row 직계 자식의 role을 모은다.
    const tags = [...table.matchAll(/<(\/?)(div|span|a)\b([^>]*)>/g)];
    const stack: (string | null)[] = [];
    const childRoles: Record<string, Set<string>> = { table: new Set(), row: new Set() };
    for (const t of tags) {
      if (t[1] === "/") { stack.pop(); if (stack.length === 0) break; continue; }
      const role = /role="([^"]+)"/.exec(t[3])?.[1] ?? null;
      const parent = stack[stack.length - 1];
      if (parent === "table" || parent === "row") childRoles[parent].add(role ?? "(none)");
      stack.push(role);
    }
    expect([...childRoles.table]).toEqual(["row"]);
    expect([...childRoles.row].sort()).toEqual(["cell", "columnheader"]);
    // 색점은 칸 안의 이름 있는 그림 — 열 머리 "주 앵커"와 짝이 맞는다(앵커 · 잔여 둘 다)
    expect(html).toContain('role="img" aria-label="주 앵커: Alpha"');
    expect(html).toContain(`role="img" aria-label="주 앵커: ${RESIDUAL_ANCHOR.name}"`);
  });
  it("Top 10 절 — 필터 없으면 '전역 Top 10' · ?anchor=면 'Top 10 · <앵커명>' · 잔여 · 0명이면 빈 표 대신 한 줄", () => {
    const row = (slug: string, papers: number): TopAuthorRow => ({
      authorId: slug, slug, name: slug.toUpperCase(), s2AuthorId: "s2", identityVerdict: null, papers, hIndex: null, citationCount: 10,
    });
    const all = wrap(<TopAuthorsSection rows={[row("ann", 9)]} view={V()} anchors={anchors} />);
    expect(all).toContain(">전역 Top 10<");
    expect(all).toContain("<table");
    expect(all).toContain(`href="/authors/ann?from=${encodeURIComponent("/authors")}"`);
    const beta = wrap(<TopAuthorsSection rows={[row("ben", 6)]} view={V({ anchor: "a1" })} anchors={anchors} />);
    expect(beta).toContain(">Top 10 · Beta<");
    expect(beta).not.toContain("전역 Top 10");
    expect(beta).not.toContain("앵커 필터와 무관");
    expect(beta).toContain("주 앵커가 Beta인 저자");
    expect(beta).toContain(`href="/authors/ben?from=${encodeURIComponent("/authors?anchor=a1")}"`); // 복귀가 필터 보기로
    const res = wrap(<TopAuthorsSection rows={[row("dee", 3)]} view={V({ anchor: R })} anchors={anchors} />);
    expect(res).toContain(`>Top 10 · ${RESIDUAL_ANCHOR.name}<`);
    const empty = wrap(<TopAuthorsSection rows={[]} view={V({ anchor: "a0" })} anchors={anchors} />);
    expect(empty).toContain(">Top 10 · Alpha<");
    expect(empty).not.toContain("<table");
    expect(empty).toContain("주 앵커가 Alpha인 저자가 없습니다");
  });
  it("모르는 ?anchor= 키(삭제 직후 딥링크 등) — 목록이 0건 안내를 하므로 Top 10 절은 중복 안내 없이 숨는다('선택한 앵커' 문구 없음)", () => {
    const view = V({ anchor: "gone" });
    // Top 10은 목록과 같은 술어(dominantMatches)라 모르는 키면 모집단이 늘 0명이다 — 절 자체가 서지 않는다.
    expect(wrap(<TopAuthorsSection rows={[]} view={view} anchors={anchors} />)).toBe("");
    const page = wrap(<ProfileAuthorTable rows={aus} anchors={anchors} view={view} after={<TopAuthorsSection rows={[]} view={view} anchors={anchors} />} />);
    expect(page.match(/없습니다/g)).toHaveLength(1); // 목록의 "해당 앵커가 주 앵커인 항목이 없습니다" 한 번만
    expect(page).toContain("해당 앵커가 주 앵커인 항목이 없습니다");
    expect(page).not.toContain("Top 10");
    expect(page).not.toContain("선택한 앵커");
  });
  it("페이지가 Top 10을 레일 필터로 좁혀 부른다(topAuthors dominantAnchor = view.anchor)", () => {
    const src = readFileSync(join(process.cwd(), "src/app/authors/page.tsx"), "utf8");
    expect(src).toContain("dominantAnchor: view.anchor");
    expect(src).toContain("<TopAuthorsSection");
    expect(src).not.toContain("레일 필터와 무관");
  });
  it("페이지가 구 앵커별 Top 저자 블록(byAnchor)을 더는 그리지 않는다", () => {
    const src = readFileSync(join(process.cwd(), "src/app/authors/page.tsx"), "utf8");
    expect(src).not.toContain("result.byAnchor");
    expect(src).not.toContain("anchorMeta");
    expect(src).toContain("ANCHOR_DIST_SORTS");
  });
});

// ── /institutions ───────────────────────────────────────────────────────────
const inst = (slug: string, paperCount: number, anchorShare: number[], dominantKey: string): InstitutionListItem => ({
  institutionId: slug, slug, name: slug.toUpperCase(), parentId: null, parentSlug: null, parentName: null, paperCount,
  directPaperCount: paperCount, childCount: 0, authorCount: 1,
  latestYear: "2024", profileCheckedAt: null, refreshRequestedAt: null, verifyAttempts: 0, ...dist(paperCount, anchorShare), dominantKey, lastYear: 2024,
});
const insts = [inst("mit", 7, [1, 0], "a0"), inst("cmu", 5, [0.4, 0.6], "a1"), inst("seed", 0, [], R)];

describe("InstitutionListBody", () => {
  it("서재 논문이 없는 기관은 목록 밖(관리 안 접힘 — 2단계) · 잔여 칩 0 · after(오간 사람 절 · 관리)는 목록 아래 · 행의 사람 수 = 내려준 셈", () => {
    const html = wrap(<InstitutionListBody list={insts} anchors={anchors} view={V()} people={{ mit: 12, cmu: 3 }} after={<p>MOVES-SECTION</p>} />);
    expect(chipCount(html, "/institutions", R, RESIDUAL_ANCHOR.name)).toBe(0);
    expect(chipCount(html, "/institutions", "a0", "Alpha")).toBe(1);
    expect(html).not.toContain(">SEED<");
    expect(html).not.toMatch(/서재 편수 0|편수 0/);
    expect(html.indexOf(">CMU<")).toBeLessThan(html.indexOf("MOVES-SECTION"));
    expect(html).toContain('aria-label="Alpha 40% · Beta 60%"');
    expect(bodyOf(html)).toContain(">12명<");
    expect(html).toContain("▼ 서재 논문"); // 편수 열 머리 = 서재 논문(기본 정렬)
    expect(html).toContain(">사람<");
    // 운영 표지는 행에서 걷었다 — 관리(InstitutionListManage)로
    const ops = [{ ...insts[0], refreshRequestedAt: new Date(), verifyAttempts: 3 }, insts[1], insts[2]];
    const body = wrap(<InstitutionListBody list={ops} anchors={anchors} view={V()} />);
    expect(body).not.toMatch(/갱신 요청됨|프로필 없음|3회 실패/);
    const manage = wrap(<InstitutionListManage list={ops} view={V()} />);
    expect(manage).toContain("프로필 갱신을 기다리는 기관 1곳");
    expect(manage).toContain("자동 처리 3회 실패한 기관 1곳");
    expect(manage).toContain("프로필이 없는 기관 3곳");
    expect(manage).toContain("서재 논문이 없는 기관 1곳");
    expect(manage).toContain(">SEED<");
  });
  it("?anchor=a1 — Beta 주 앵커 기관만 · 열 머리 'Beta 비율'", () => {
    const html = wrap(<InstitutionListBody list={insts} anchors={anchors} view={V({ anchor: "a1" })} />);
    expect(bodyOf(html)).toContain(">CMU<");
    expect(bodyOf(html)).not.toContain(">MIT<");
    expect(linkTo(html, "/institutions?anchor=a1&amp;sort=anchor", "Beta 비율")).toBe(true);
  });
  it("행 = 점·이름·편수·막대·연도 칸(열 머리와 같은 격자) · 연도 열 정렬", () => {
    const html = wrap(<InstitutionListBody list={insts} anchors={anchors} view={V({ sort: "recent" })} />);
    expect(linkTo(html, "/institutions?sort=recent", "▼ 연도")).toBe(true);
    expect(bodyOf(html)).toContain(">7편<");
    expect(bodyOf(html)).toContain(">2024<");
  });
});

// ── /venues ──────────────────────────────────────────────────────────────────
const ven = (slug: string, paperCount: number, anchorShare: number[], dominantKey: string | null): VenueLensRow => ({
  slug, shortName: slug === NONE_SLUG ? "미게재" : slug.toUpperCase(), fullName: null, kind: slug === NONE_SLUG ? null : "conference",
  paperCount, noteCounts: [], loadPct: 0, ...(dominantKey == null ? dist(0, []) : dist(paperCount, anchorShare)), dominantKey, lastYear: 2024,
});
const vens = [ven("neurips", 8, [0.5, 0.5], "a0"), ven(NONE_SLUG, 20, [], null), ven("cvpr", 6, [0.1, 0.9], "a1"), ven("icml", 2, [0.9, 0.1], "a0")];

describe("VenueListBody", () => {
  it("미게재는 분포 밖 — 전체에만 서고 잔여 칩에 세지 않는다 · 막대 칸은 '—'", () => {
    const html = wrap(<VenueListBody rows={vens} anchors={anchors} view={V()} />);
    expect(chipCount(html, "/venues", R, RESIDUAL_ANCHOR.name)).toBe(0);
    expect(chipCount(html, "/venues", "a0", "Alpha")).toBe(2);
    expect(bodyOf(html)).toContain(">미게재<");
    expect(html).toContain('aria-label="Alpha 10% · Beta 90%"');
  });
  it("열 머리 — 편수·앵커·연도 정렬 링크 + 유형·하중 공급·보기 · 집중도 정렬에서 미게재(분포 밖)는 0", () => {
    const html = wrap(<VenueListBody rows={vens} anchors={anchors} view={V({ sort: "anchor" })} />);
    expect(linkTo(html, "/venues", "편수")).toBe(true);
    expect(linkTo(html, "/venues?sort=anchor", "▼ 앵커 집중도")).toBe(true);
    expect(linkTo(html, "/venues?sort=recent", "연도")).toBe(true);
    expect(html).toContain("하중 공급");
    // CVPR 0.9 = ICML 0.9 → 편수(CVPR 6 > ICML 2) → NEURIPS 0.5 → 미게재 0
    expect(order(html, ["CVPR", "ICML", "NEURIPS", "미게재"]).every((v, i, a) => v > -1 && (i === 0 || a[i - 1] < v))).toBe(true);
  });
  it("?anchor=a0&sort=anchor — ICML(0.9) → NEURIPS(0.5), 미게재·CVPR 없음", () => {
    const html = wrap(<VenueListBody rows={vens} anchors={anchors} view={V({ anchor: "a0", sort: "anchor" })} />);
    const [icml, neurips] = order(html, ["ICML", "NEURIPS"]);
    expect(icml).toBeGreaterThan(-1);
    expect(icml).toBeLessThan(neurips);
    expect(bodyOf(html)).not.toContain(">미게재<");
    expect(bodyOf(html)).not.toContain(">CVPR<");
  });
});

// ── 레일 머리줄·요약 타일(stats) — 네 분포 페이지 공통 ─────────────────────────
/** 레일 요약 타일의 숫자 — `<div …>값</div><div …>라벨</div>`. 없으면 null. */
const tileValue = (html: string, label: string) => {
  const side = html.slice(html.indexOf('class="anchor-rail-side"'));
  const m = side.match(new RegExp(String.raw`font-size:17px;font-weight:600;color:var\(--text\)">([^<]*)</div><div style="font-size:11px;color:var\(--muted\)">${label.replace(/[()]/g, String.raw`\$&`)}</div>`));
  return m ? m[1] : null;
};

describe("레일 머리줄·요약 타일 — 앵커 N/6 + [관리] 버튼 · stats 숫자 타일(라벨 아래·숫자 위)", () => {
  const side = (html: string) => html.slice(html.indexOf('class="anchor-rail-side"'));
  it("/benchmarks — 벤치마크·사용·0편 타일 · 머리줄 앵커 2/6 · 관리 버튼 ?from=/benchmarks", () => {
    const html = wrap(<BenchmarkListBody list={bms} anchors={anchors} view={V()} />);
    expect(tileValue(html, "벤치마크")).toBe(String(bms.length));
    expect(tileValue(html, "사용")).toBe(String(bms.filter((b) => b.count > 0).length));
    expect(tileValue(html, "0편")).toBe(String(bms.filter((b) => b.count === 0).length));
    expect(side(html)).toContain("앵커 2/6");
    expect(side(html)).toContain('href="/anchors?from=%2Fbenchmarks"');
    expect(html).not.toContain("앵커 관리 →");
  });
  it("/authors — 프로필 저자·검증·미검증 타일", () => {
    const html = wrap(<ProfileAuthorTable rows={aus} anchors={anchors} view={V()} />);
    expect(tileValue(html, "프로필 저자")).toBe(String(aus.length));
    expect(tileValue(html, "검증")).not.toBeNull();
    expect(tileValue(html, "확인 전")).not.toBeNull();
    expect(side(html)).toContain('href="/anchors?from=%2Fauthors"');
  });
  // 기관 스펙 §17.4 /institutions(2단계): 산하를 둔 기관 행의 편수는 계열 전체(family.ts distinct) — 이름 옆 꼬리는 `산하 N곳`(옛 "계열 전체 · 직접 N편" —
  // §17.1 규칙 3 금지어) · 산하 기관 행은 `X 산하`.
  it("산하를 둔 기관 행 — 편수 칸 = 계열 전체 · 이름 옆 `산하 4곳` · 산하 기관은 `GOOGLE 산하` · 잎 행에는 없다", () => {
    const parent: InstitutionListItem = { ...inst("google", 50, [1, 0], "a0"), directPaperCount: 16, childCount: 4 };
    const child: InstitutionListItem = { ...inst("gdm", 20, [1, 0], "a0"), parentId: "google", parentSlug: "google", parentName: "GOOGLE" };
    const html = wrap(<InstitutionListBody list={[parent, child, ...insts]} anchors={anchors} view={V()} />);
    expect(bodyOf(html)).toContain(">50편<");
    expect(bodyOf(html)).toContain(">산하 4곳<");
    expect(bodyOf(html)).toContain(">GOOGLE 산하<");
    expect(bodyOf(html)).not.toMatch(/계열|직접/);
    expect((bodyOf(html).match(/산하 \d+곳/g) ?? []).length).toBe(1);
  });
  it("/institutions — 산하 기관 · 오간 사람(→ #moves) 타일(옛 서재 기관 · 편수 0 · 상위 있음)", () => {
    const html = wrap(<InstitutionListBody list={insts} anchors={anchors} view={V()} movers={85} />);
    expect(tileValue(html, "산하 기관")).toBe("0");
    expect(html).toContain('href="#moves"');
    expect(html).not.toMatch(/서재 기관|편수 0|상위 있음/);
    expect(side(html)).toContain('href="/anchors?from=%2Finstitutions"');
  });
  it("/venues — 출처·게재(편)·미게재(편) 타일", () => {
    const html = wrap(<VenueListBody rows={vens} anchors={anchors} view={V()} />);
    expect(tileValue(html, "출처")).not.toBeNull();
    expect(tileValue(html, "게재(편)")).not.toBeNull();
    expect(tileValue(html, "미게재(편)")).not.toBeNull();
    expect(side(html)).toContain('href="/anchors?from=%2Fvenues"');
  });
  it("앵커 0개 — 머리줄 앵커 0/6 · 관리 버튼 강조 · 안내 한 줄", () => {
    const html = wrap(<BenchmarkListBody list={bms} anchors={[]} view={V()} />);
    expect(side(html)).toContain("앵커 0/6");
    expect(side(html)).toContain("border:1px solid var(--accent-teal)");
    expect(side(html)).toContain("앵커를 지정하면 절이 생깁니다");
  });
});
