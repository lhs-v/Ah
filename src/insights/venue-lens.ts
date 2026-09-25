/** venue 렌즈 목록(§9 소비자, 07-18) — "출처별로 서재를 자르면 어떻게 보이나"의 직답.
 * 동등 비교 원칙: 미게재(arXiv 직행)도 학회들과 나란한 한 행(slug "none" — 서재 ?venue=·
 * 지도 ?venue= 딥링크와 같은 키). 순수 빌더 — 로더는 rows만 뽑고 조립은 여기서(테스트 가능). */
import { cmpStr } from "@/lib/cmp";
import { sql, eq, inArray, and } from "drizzle-orm";
import { papers, venues, citations } from "@/db/schema";
import type { Db } from "@/db/client";
import { NONE_SLUG, UNPUBLISHED } from "./venue-constants";

export { NONE_SLUG }; // 정의는 venue-constants(클라 안전 단일 원천) — 기존 소비처 호환 재수출.

export type VenueLensVenue = {
  slug: string;
  shortName: string;
  fullName: string | null;
  kind: "conference" | "journal" | "workshop" | "other";
};
export type VenueLensPaper = { venueSlug: string | null; venueNote: string | null }; // null slug = 미게재
export type VenueLensLoad = { venueSlug: string | null; n: number }; // load 간선 피인용측 집계

export type VenueLensRow = {
  slug: string; // venue slug 또는 NONE_SLUG(미게재)
  shortName: string; // NeurIPS / 미게재(arXiv 직행)
  fullName: string | null;
  kind: VenueLensVenue["kind"] | null; // null = 미게재 행
  paperCount: number;
  noteCounts: { note: string; n: number }[]; // oral·spotlight 등 비고 라벨 분해(빈도순)
  loadPct: number; // 하중 간선 공급 점유율(피인용측 venue 기준 — 편수 아님, §9 중요도 줄)
};

/** venue별 편수·비고·하중 점유율 조립 — 편수 0 정본은 숨긴다(라벨 재조정 잔행 노이즈). */
export function buildVenueLens(
  venueRows: VenueLensVenue[],
  paperRows: VenueLensPaper[],
  loadRows: VenueLensLoad[],
): VenueLensRow[] {
  const paperCount = new Map<string, number>(); // key = slug 또는 NONE_SLUG
  const noteCount = new Map<string, Map<string, number>>();
  const keyOf = (slug: string | null) => slug ?? NONE_SLUG;
  for (const p of paperRows) {
    const k = keyOf(p.venueSlug);
    paperCount.set(k, (paperCount.get(k) ?? 0) + 1);
    if (p.venueNote) {
      const m = noteCount.get(k) ?? new Map<string, number>();
      m.set(p.venueNote, (m.get(p.venueNote) ?? 0) + 1);
      noteCount.set(k, m);
    }
  }
  const loadTotal = loadRows.reduce((a, r) => a + r.n, 0);
  const loadByKey = new Map(loadRows.map((r) => [keyOf(r.venueSlug), r.n] as const));
  const pctOf = (k: string) => (loadTotal ? Math.round(((loadByKey.get(k) ?? 0) / loadTotal) * 100) : 0);
  const notesOf = (k: string) =>
    [...(noteCount.get(k) ?? new Map<string, number>()).entries()]
      .map(([note, n]) => ({ note, n }))
      .sort((a, b) => b.n - a.n || cmpStr(a.note, b.note));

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
    });
  }
  return rows.sort((a, b) => b.paperCount - a.paperCount || b.loadPct - a.loadPct || cmpStr(a.shortName, b.shortName));
}

/** 로더 — 정본 전량 + 논문(venue 조인) + load 간선 피인용측 집계. */
export async function loadVenueLens(db: Db): Promise<VenueLensRow[]> {
  const [venueRows, paperRows, loadRows] = await Promise.all([
    db.select({ slug: venues.slug, shortName: venues.shortName, fullName: venues.fullName, kind: venues.kind }).from(venues),
    db
      .select({ venueSlug: venues.slug, venueNote: papers.venueNote })
      .from(papers)
      .leftJoin(venues, eq(venues.id, papers.venueId)),
    db
      .select({ venueSlug: venues.slug, n: sql<number>`count(*)::int` })
      .from(citations)
      .innerJoin(papers, eq(papers.id, citations.citedId))
      .leftJoin(venues, eq(venues.id, papers.venueId))
      .where(and(eq(citations.tier, "load"), inArray(citations.status, ["auto", "approved"])))
      .groupBy(venues.slug),
  ]);
  return buildVenueLens(
    venueRows,
    paperRows.map((r) => ({ venueSlug: r.venueSlug ?? null, venueNote: r.venueNote ?? null })),
    loadRows.map((r) => ({ venueSlug: r.venueSlug ?? null, n: r.n })),
  );
}
