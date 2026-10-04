/** venue 렌즈 목록(§9 소비자, 07-18) — "출처별로 서재를 자르면 어떻게 보이나"의 직답.
 * 동등 비교 원칙: 미게재(arXiv 직행)도 학회들과 나란한 한 행(slug "none" — 서재 ?venue=·
 * 지도 ?venue= 딥링크와 같은 키). 순수 빌더 — 로더는 rows만 뽑고 조립은 여기서(테스트 가능). */
import { cmpStr } from "@/lib/cmp";
import { sql, eq, inArray, and } from "drizzle-orm";
import { papers, venues, citations } from "@/db/schema";
import type { Db } from "@/db/client";
import { NONE_SLUG, UNPUBLISHED } from "./venue-constants";
import { CONFIRMED_CITATION_STATUSES } from "@/citations/tier";
import { yearOf } from "@/lib/year";
import { loadPaperAnchors, type AnchorsView } from "@/anchors/load";
import { anchorDistFields, maxYear, type AnchorDistFields } from "@/anchors/distribution";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";

export { NONE_SLUG }; // 정의는 venue-constants(클라 안전 단일 원천) — 기존 소비처 호환 재수출.

export type VenueLensVenue = {
  slug: string;
  shortName: string;
  fullName: string | null;
  kind: "conference" | "journal" | "workshop" | "other";
};
// null slug = 미게재 · id·year는 앵커 분포(2단계) 재료 — 없으면 분포 없이(빈 paperIds) 조립한다.
export type VenueLensPaper = { venueSlug: string | null; venueNote: string | null; id?: string; year?: number | null };
export type VenueLensLoad = { venueSlug: string | null; n: number }; // load 간선 피인용측 집계

export type VenueLensRow = {
  slug: string; // venue slug 또는 NONE_SLUG(미게재)
  shortName: string; // NeurIPS / 미게재(arXiv 직행)
  fullName: string | null;
  kind: VenueLensVenue["kind"] | null; // null = 미게재 행
  paperCount: number;
  noteCounts: { note: string; n: number }[]; // oral·spotlight 등 비고 라벨 분해(빈도순)
  loadPct: number; // 하중 간선 공급 점유율(피인용측 venue 기준 — 편수 아님, §9 중요도 줄)
} & Omit<AnchorDistFields, "dominantKey"> & {
  /** 주 앵커 키(anchorId | residual). 미게재 행은 null — 출처가 아니라 분포에서 뺀다(레일 칩·필터 밖, "전체"에만). */
  dominantKey: string | null;
};

/** venue별 편수·비고·하중 점유율 조립 — 편수 0 정본은 숨긴다(라벨 재조정 잔행 노이즈).
 *  view(요청당 1회 loadPaperAnchors)가 있으면 정본 venue 행마다 앵커 분포(anchors/distribution)를 싣는다.
 *  미게재 행은 분포에서 뺀다(paperIds [] · dominantKey null) — lastYear만 싣는다. */
export function buildVenueLens(
  venueRows: VenueLensVenue[],
  paperRows: VenueLensPaper[],
  loadRows: VenueLensLoad[],
  view?: AnchorsView,
): VenueLensRow[] {
  const paperCount = new Map<string, number>(); // key = slug 또는 NONE_SLUG
  const noteCount = new Map<string, Map<string, number>>();
  const members = new Map<string, { ids: string[]; years: (number | null)[] }>();
  const keyOf = (slug: string | null) => slug ?? NONE_SLUG;
  for (const p of paperRows) {
    const k = keyOf(p.venueSlug);
    paperCount.set(k, (paperCount.get(k) ?? 0) + 1);
    const m = members.get(k) ?? { ids: [], years: [] };
    if (p.id != null) m.ids.push(p.id);
    m.years.push(p.year ?? null);
    members.set(k, m);
    if (p.venueNote) {
      const notes = noteCount.get(k) ?? new Map<string, number>();
      notes.set(p.venueNote, (notes.get(p.venueNote) ?? 0) + 1);
      noteCount.set(k, notes);
    }
  }
  const loadTotal = loadRows.reduce((a, r) => a + r.n, 0);
  const loadByKey = new Map(loadRows.map((r) => [keyOf(r.venueSlug), r.n] as const));
  const pctOf = (k: string) => (loadTotal ? Math.round(((loadByKey.get(k) ?? 0) / loadTotal) * 100) : 0);
  const notesOf = (k: string) =>
    [...(noteCount.get(k) ?? new Map<string, number>()).entries()]
      .map(([note, n]) => ({ note, n }))
      .sort((a, b) => b.n - a.n || cmpStr(a.note, b.note));
  const distOf = (k: string) => {
    const m = members.get(k) ?? { ids: [], years: [] };
    if (view) return anchorDistFields(m.ids, m.years, view);
    return { paperIds: [...new Set(m.ids)], anchorShare: [], anchored: 0, dominantKey: RESIDUAL_ANCHOR.key, lastYear: maxYear(m.years) };
  };

  const rows: VenueLensRow[] = venueRows
    .filter((v) => (paperCount.get(v.slug) ?? 0) > 0)
    .map((v) => ({
      slug: v.slug,
      shortName: v.shortName,
      fullName: v.fullName,
      kind: v.kind,
      paperCount: paperCount.get(v.slug) ?? 0,
      noteCounts: notesOf(v.slug),
      loadPct: pctOf(v.slug),
      ...distOf(v.slug),
    }));
  // 미게재 행 — 학회들과 같은 정렬 규칙에 태워 나란히(고정석 아님 — 동등 비교).
  if ((paperCount.get(NONE_SLUG) ?? 0) > 0) {
    rows.push({
      slug: NONE_SLUG,
      shortName: UNPUBLISHED,
      fullName: null,
      kind: null,
      paperCount: paperCount.get(NONE_SLUG)!,
      noteCounts: [],
      loadPct: pctOf(NONE_SLUG),
      paperIds: [],
      anchorShare: [],
      anchored: 0,
      dominantKey: null,
      lastYear: distOf(NONE_SLUG).lastYear,
    });
  }
  return rows.sort((a, b) => b.paperCount - a.paperCount || b.loadPct - a.loadPct || cmpStr(a.shortName, b.shortName));
}

/** 로더 — 정본 전량 + 논문(venue 조인) + load 간선 피인용측 집계. view 생략 시 앵커 로더를 스스로 1회 읽는다. */
export async function loadVenueLens(db: Db, view?: AnchorsView): Promise<VenueLensRow[]> {
  const [venueRows, paperRows, loadRows, v] = await Promise.all([
    db.select({ slug: venues.slug, shortName: venues.shortName, fullName: venues.fullName, kind: venues.kind }).from(venues),
    db
      .select({ venueSlug: venues.slug, venueNote: papers.venueNote, id: papers.id, publicationDate: papers.publicationDate })
      .from(papers)
      .leftJoin(venues, eq(venues.id, papers.venueId)),
    db
      .select({ venueSlug: venues.slug, n: sql<number>`count(*)::int` })
      .from(citations)
      .innerJoin(papers, eq(papers.id, citations.citedId))
      .leftJoin(venues, eq(venues.id, papers.venueId))
      .where(and(eq(citations.tier, "load"), inArray(citations.status, CONFIRMED_CITATION_STATUSES)))
      .groupBy(venues.slug),
    view ? Promise.resolve(view) : loadPaperAnchors(db),
  ]);
  return buildVenueLens(
    venueRows,
    paperRows.map((r) => ({ venueSlug: r.venueSlug ?? null, venueNote: r.venueNote ?? null, id: r.id, year: yearOf(r.publicationDate) })),
    loadRows.map((r) => ({ venueSlug: r.venueSlug ?? null, n: r.n })),
    v,
  );
}
