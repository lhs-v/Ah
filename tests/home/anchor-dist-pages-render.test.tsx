/**
 * 앵커 분포 레일(2단계) — /benchmarks·/authors·/institutions·/venues 본문 정적 렌더.
 * 칩 = 전체·앵커(position 순)·잔여, 개수 = 주 앵커가 그 칩인 항목 수 · ?anchor= 필터 · ?sort=anchor(고른 앵커 비율 desc) · 행 막대·색점.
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
import { InstitutionListBody } from "@/app/institutions/institution-list-body";
import { VenueListBody } from "@/app/venues/venue-list-body";
import type { AuthorListItem, BenchmarkListItem, InstitutionListItem } from "@/classify/lens-queries";
import type { VenueLensRow } from "@/insights/venue-lens";
import { NONE_SLUG } from "@/insights/venue-constants";
import { ANCHOR_HUES, RESIDUAL_ANCHOR } from "@/anchors/palette";
import { SECTION_ROW_LIMIT } from "@/anchors/vocab";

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
  it("필터 · 앵커 비율순(고른 앵커 share desc) · 전체에서 anchor 정렬은 편수순으로 물러선다", () => {
    expect(anchorDistRows(items, V({ anchor: "a0" }), anchors, id).map((t) => t.name)).toEqual(["x", "y"]);
    expect(anchorDistRows(items, V({ anchor: "a1", sort: "anchor" }), anchors, id).map((t) => t.name)).toEqual(["z"]);
    expect(anchorDistRows(items, V({ sort: "anchor" }), anchors, id).map((t) => t.name)).toEqual(["n", "x", "z", "y", "w"]);
    expect(anchorDistRows(items, V({ sort: "recent" }), anchors, id).map((t) => t.name)).toEqual(["n", "y", "z", "x", "w"]);
    expect(anchorDistRows(items, V({ anchor: R }), anchors, id).map((t) => t.name)).toEqual(["w"]);
  });
  it("readSectionView(ANCHOR_DIST_SORTS)는 sort=anchor를 읽고, 기본 목록은 편수순으로 떨군다", () => {
    expect(readSectionView({ sort: "anchor", anchor: "a1" }, ANCHOR_DIST_SORTS)).toEqual({ anchor: "a1", sort: "anchor", all: false });
    expect(readSectionView({ sort: "anchor" }).sort).toBe("papers");
  });
});

// ── /benchmarks ──────────────────────────────────────────────────────────────
const bm = (slug: string, count: number, anchorShare: number[], dominantKey: string | null, lastYear: number | null = 2024): BenchmarkListItem => ({
  benchmarkId: slug, slug, name: slug.toUpperCase(), count, topTitle: `${slug} top`, ...dist(count, anchorShare), dominantKey, lastYear,
});
// zero = 0편(로더가 dominantKey null) · lone = 1편 전부 잔여
const bms = [bm("mmlu", 5, [0.6, 0.4], "a0"), bm("gsm", 3, [0.9, 0.1], "a0"), bm("coco", 4, [0, 1], "a1"), bm("lone", 1, [], R), bm("zero", 0, [], null, null)];

describe("BenchmarkListBody", () => {
  it("칩 개수 = 주 앵커 항목 수 · 행에 막대(aria-label)·색점 · 앵커 비율순은 필터 없으면 비활성", () => {
    const html = wrap(<BenchmarkListBody list={bms} anchors={anchors} view={V()} />);
    expect(chipCount(html, "/benchmarks", "a0", "Alpha")).toBe(2);
    expect(chipCount(html, "/benchmarks", "a1", "Beta")).toBe(1);
    expect(chipCount(html, "/benchmarks", R, RESIDUAL_ANCHOR.name)).toBe(1); // lone만 — 0편 zero는 분포 밖
    expect(html).toContain('aria-label="Alpha 60% · Beta 40%"');
    expect(html).toContain('data-dominant="a1"');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain("앵커 비율순");
    expect(html).not.toContain("1편 항목 포함"); // ?all 토글은 숨김
    expect(order(html, ["MMLU", "COCO", "GSM", "LONE", "ZERO"]).every((v, i, a) => i === 0 || a[i - 1] < v)).toBe(true);
    expect(html).toContain('role="img"'); // ShareBar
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
  it("정렬 물러섬 — 잔여·모르는 키에서 sort=anchor면 편수순이 현재 · 전체·잔여로 가는 칩 링크는 sort=anchor를 떨군다", () => {
    const res = wrap(<BenchmarkListBody list={bms} anchors={anchors} view={V({ anchor: R, sort: "anchor" })} />);
    expect(res).toMatch(/aria-current="true"[^>]*>편수순</);
    const a0 = wrap(<BenchmarkListBody list={bms} anchors={anchors} view={V({ anchor: "a0", sort: "anchor" })} />);
    expect(a0).toContain('href="/benchmarks?anchor=residual"');
    expect(a0).toContain('href="/benchmarks"');
    expect(a0).toContain('href="/benchmarks?anchor=a1&amp;sort=anchor"');
    expect(a0).toMatch(/aria-current="true"[^>]*>앵커 비율순</);
    const unknown = wrap(<BenchmarkListBody list={bms} anchors={anchors} view={V({ anchor: "gone", sort: "anchor" })} />);
    expect(unknown).toMatch(/aria-current="true"[^>]*>편수순</);
  });
  it("?anchor=a0&sort=anchor — Alpha 주 앵커만, Alpha 비율 desc(GSM 0.9 → MMLU 0.6) · 정렬 링크 활성", () => {
    const html = wrap(<BenchmarkListBody list={bms} anchors={anchors} view={V({ anchor: "a0", sort: "anchor" })} />);
    const [gsm, mmlu] = order(html, ["GSM", "MMLU"]);
    expect(gsm).toBeGreaterThan(-1);
    expect(gsm).toBeLessThan(mmlu);
    expect(bodyOf(html)).not.toContain(">COCO<");
    expect(html).toContain('href="/benchmarks?anchor=a0&amp;sort=anchor"');
    expect(html).not.toContain('aria-disabled="true"');
  });
  it("12행 뒤 '더 보기'는 목록 전체에 1회", () => {
    const many = Array.from({ length: SECTION_ROW_LIMIT + 3 }, (_, i) => bm(`b${String(i).padStart(2, "0")}`, 20 - i, [1, 0], "a0"));
    const html = wrap(<BenchmarkListBody list={many} anchors={anchors} view={V()} />);
    expect(html.match(/더 보기 3 ▸/g)).toHaveLength(1);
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
  it("앵커 비율순은 링크 논문 전체 기준(rowShare) — 1/20편 저자가 9/10편 저자 위에 서지 않는다 · 막대에 잔여 회색 구간", () => {
    const few = au("few", 20, [0, 1], "a1", 1); // 앵커 있는 논문 1편(Beta) — 행 비율 Beta 5%
    const many = au("many", 10, [0.1, 0.9], "a1"); // Beta 90%
    const html = wrap(<ProfileAuthorTable rows={[few, many]} anchors={anchors} view={V({ anchor: "a1", sort: "anchor" })} />);
    const [m, f] = order(html, ["MANY", "FEW"]);
    expect(m).toBeGreaterThan(-1);
    expect(m).toBeLessThan(f);
    expect(html).toContain('aria-label="Beta 5% · 잔여 95%"');
  });
  it("grid 행 접근성 — role table·row·columnheader·cell", () => {
    const html = wrap(<ProfileAuthorTable rows={aus} anchors={anchors} view={V()} />);
    expect(html).toContain('role="table" aria-label="프로필 저자"');
    expect(html).toContain('role="columnheader"');
    expect(html.match(/role="row"/g)).toHaveLength(aus.length + 1);
    expect(html.match(/role="cell"/g)).toHaveLength(aus.length * 7);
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
  institutionId: slug, slug, name: slug.toUpperCase(), parentId: null, parentSlug: null, parentName: null, paperCount, authorCount: 1,
  latestYear: "2024", profileCheckedAt: null, refreshRequestedAt: null, verifyAttempts: 0, ...dist(paperCount, anchorShare), dominantKey, lastYear: 2024,
});
const insts = [inst("mit", 7, [1, 0], "a0"), inst("cmu", 5, [0.4, 0.6], "a1"), inst("seed", 0, [], R)];

describe("InstitutionListBody", () => {
  it("편수 0 기관은 레일 밖 접힘 줄 · 잔여 칩 0 · after(이동 그래프 등)는 목록 아래", () => {
    const html = wrap(<InstitutionListBody list={insts} anchors={anchors} view={V()} after={<p>MOVE-GRAPH</p>} />);
    expect(chipCount(html, "/institutions", R, RESIDUAL_ANCHOR.name)).toBe(0);
    expect(chipCount(html, "/institutions", "a0", "Alpha")).toBe(1);
    expect(html).toContain("서재 편수 0인 기관 1곳");
    expect(html.indexOf(">CMU<")).toBeLessThan(html.indexOf("MOVE-GRAPH"));
    expect(html).toContain('aria-label="Alpha 40% · Beta 60%"');
  });
  it("?anchor=a1 — Beta 주 앵커 기관만", () => {
    const html = wrap(<InstitutionListBody list={insts} anchors={anchors} view={V({ anchor: "a1" })} />);
    expect(bodyOf(html)).toContain(">CMU<");
    expect(bodyOf(html)).not.toContain(">MIT<");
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
  it("?anchor=a0&sort=anchor — ICML(0.9) → NEURIPS(0.5), 미게재·CVPR 없음", () => {
    const html = wrap(<VenueListBody rows={vens} anchors={anchors} view={V({ anchor: "a0", sort: "anchor" })} />);
    const [icml, neurips] = order(html, ["ICML", "NEURIPS"]);
    expect(icml).toBeGreaterThan(-1);
    expect(icml).toBeLessThan(neurips);
    expect(bodyOf(html)).not.toContain(">미게재<");
    expect(bodyOf(html)).not.toContain(">CVPR<");
  });
});
