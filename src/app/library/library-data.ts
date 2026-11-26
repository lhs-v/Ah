/**
 * 서재 목록 재료 — 페이지를 열 때 한 번(2026-11-26 사용자 "앵커를 눌렀을 때 리스트가 바뀌는 부분에 부하"). 목록이 그리는 칸만 읽는다: 전엔
 * `db.select().from(papers)`가 본문(full_text)·쪽(pages)·첫 쪽까지 전 칸을 읽어 요청마다 85MB(실측 622편 · 242ms — pages·full_text가 각 20MB)를 JS로
 * 옮겼는데 목록은 그중 아무것도 그리지 않는다. 칩·정렬·출처·검색 전환은 이 재료로 브라우저가 한다(library-list · library-view).
 * 표시 값(출처 약칭·기관 한 줄·표지 문구)은 여기서 만든다 — 클라 목록이 서버 전용 부품(기관 로더 등)을 부르지 않게. 서버 전용(DB).
 * 행마다 쿼리 금지 — 저자·하이라이트·저장소·모델은 표 하나에 한 번씩 모아 맵으로 잇는다(옛 페이지 그대로).
 */
import { count, desc, eq, max, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { authors, highlights, paperArtifacts, paperAuthors, paperRepos, papers, venues } from "@/db/schema";
import { cmpStr } from "@/lib/cmp";
import { NONE_SLUG, UNPUBLISHED } from "@/insights/venue-constants";
import { loadPaperAnchors } from "@/anchors/load";
import { loadPaperOrgs, orgLine } from "@/institutions/display";
import { isBibliographyOnly, noPdfReasonLine } from "@/papers/no-pdf";
import { metaSourceBadge, venueLabel } from "../display-helpers";
import { fmtDayKo } from "../format-time";
import { libraryAnchors } from "../library-anchors";
import type { AreaChip, VenueOption } from "../library-filters";
import { SUMMARY_MAX, type LibraryRow } from "./library-view";

export type LibraryData = { rows: LibraryRow[]; chips: AreaChip[]; emptyHint: string | null; venueOptions: VenueOption[] };

export async function loadLibrary(db: Db): Promise<LibraryData> {
  const rows = await db
    .select({
      id: papers.id, title: papers.title, citationCount: papers.citationCount, publicationDate: papers.publicationDate, createdAt: papers.createdAt,
      venueId: papers.venueId, venueYear: papers.venueYear, venueNote: papers.venueNote, venue: papers.venue,
      // 요약 한 줄 = tldr ?? abstract(옛 행과 같은 사슬) — 앞 SUMMARY_MAX자만(화면은 한 줄 말줄임이다).
      summary: sql<string | null>`left(coalesce(${papers.tldr}, ${papers.abstract}), ${SUMMARY_MAX})`,
      status: papers.status, trendingScore: papers.trendingScore, metaSource: papers.metaSource,
      pdfPath: papers.pdfPath, noPdfReason: papers.noPdfReason, noPdfAt: papers.noPdfAt, queueState: papers.queueState, mapStatus: papers.mapStatus,
    })
    .from(papers)
    .orderBy(desc(papers.createdAt));
  // §9 venue 정본(소규모 전량) — 약칭·slug.
  const venueRows = await db.select({ id: venues.id, shortName: venues.shortName, slug: venues.slug }).from(venues);
  const venueOf = new Map(venueRows.map((v) => [v.id, v]));
  // 목록엔 1저자 + 인원수만 필요 — 전체 저자 로드는 대작(Gemini 1,343명)에서 렌더가 폭주한다.
  const firstAuthors = await db
    .select({ paperId: paperAuthors.paperId, name: authors.name })
    .from(paperAuthors)
    .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
    .where(eq(paperAuthors.position, 0));
  const authorCounts = await db.select({ paperId: paperAuthors.paperId, n: count() }).from(paperAuthors).groupBy(paperAuthors.paperId);
  // 행 메타의 기관 = 지도·팔레트·논문 머리와 같은 한 규칙(institutions/display.ts — 기관 스펙 §15).
  const orgsOf = await loadPaperOrgs(db);
  const highlightCounts = await db.select({ paperId: highlights.paperId, n: count() }).from(highlights).groupBy(highlights.paperId);
  // 마이크로 표지: ★ = 공식 저장소 중 최대 스타 · ⬡ = kind 'model' 아티팩트 수.
  const officialStars = await db
    .select({ paperId: paperRepos.paperId, stars: max(paperRepos.stars) })
    .from(paperRepos)
    .where(eq(paperRepos.isOfficial, true))
    .groupBy(paperRepos.paperId);
  const modelCounts = await db
    .select({ paperId: paperArtifacts.paperId, n: count() })
    .from(paperArtifacts)
    .where(eq(paperArtifacts.kind, "model"))
    .groupBy(paperArtifacts.paperId);
  const firstOf = new Map(firstAuthors.map((a) => [a.paperId, a.name]));
  const countOf = new Map(authorCounts.map((c) => [c.paperId, Number(c.n)]));
  const highlightOf = new Map(highlightCounts.map((c) => [c.paperId, Number(c.n)]));
  const starOf = new Map(officialStars.map((r) => [r.paperId, Number(r.stars ?? 0)]));
  const modelOf = new Map(modelCounts.map((r) => [r.paperId, Number(r.n)]));

  // 앵커 묶음: 논문 → 앵커(로더 1회). 칩·행 라벨·빈 상태는 한 벌(library-anchors — 칩과 행이 갈라지지 않게).
  const anchorLib = libraryAnchors(await loadPaperAnchors(db), rows.map((p) => p.id));

  // 출처 셀렉트 옵션(07-18 사용자: 필터는 서재 안에서 직접) — 편수 있는 정본만 + 미게재. /venues와 같은 규칙(편수순 · 미게재는 나란한 옵션 · 키 "none").
  const venueCount = new Map<string, number>(); // key = venueId 또는 NONE_SLUG(미게재)
  for (const p of rows) {
    const k = p.venueId ?? NONE_SLUG;
    venueCount.set(k, (venueCount.get(k) ?? 0) + 1);
  }
  const noneCount = venueCount.get(NONE_SLUG) ?? 0;
  const venueOptions: VenueOption[] = [
    ...venueRows.filter((v) => (venueCount.get(v.id) ?? 0) > 0).map((v) => ({ slug: v.slug, shortName: v.shortName, n: venueCount.get(v.id)! })),
    ...(noneCount > 0 ? [{ slug: NONE_SLUG, shortName: UNPUBLISHED, n: noneCount }] : []),
  ].sort((a, b) => b.n - a.n || cmpStr(a.shortName, b.shortName));

  return {
    rows: rows.map((p): LibraryRow => {
      const v = p.venueId ? venueOf.get(p.venueId) : undefined;
      return {
        id: p.id,
        title: p.title,
        citations: p.citationCount,
        date: p.publicationDate,
        addedAt: p.createdAt.getTime(),
        anchor: anchorLib.labelOf(p.id).key,
        venueSlug: v?.slug ?? null,
        venueText: venueLabel({ shortName: v?.shortName ?? null, venueYear: p.venueYear, venueNote: p.venueNote, fallbackVenue: p.venue }),
        first: firstOf.get(p.id) ?? null,
        authors: countOf.get(p.id) ?? 0,
        org: orgLine(orgsOf.get(p.id)),
        summary: p.summary,
        highlights: highlightOf.get(p.id) ?? 0,
        stars: starOf.get(p.id) ?? 0,
        models: modelOf.get(p.id) ?? 0,
        comet: p.trendingScore != null && p.trendingScore > 0,
        // 서지 출처 표지(2026-09-20 폴백 사슬) — S2 밖 경로(arxiv_api·pdf_only)만. 문구는 논문 페이지 헤더와 같은 원천.
        metaBadge: metaSourceBadge(p.metaSource),
        // 서지만 있는 논문(2026-11-25 — 본문 PDF 없음, src/papers/no-pdf.ts 한 술어): 표지 title = 까닭·확인한 날.
        noPdf: isBibliographyOnly(p) && p.noPdfReason != null ? `본문(PDF) 없음 — ${noPdfReasonLine(p.noPdfReason, p.noPdfAt ? fmtDayKo(p.noPdfAt) : null)}` : null,
        status: p.status,
        queueState: p.queueState,
        mapStatus: p.mapStatus,
      };
    }),
    chips: anchorLib.chips,
    emptyHint: anchorLib.emptyHint,
    venueOptions,
  };
}
