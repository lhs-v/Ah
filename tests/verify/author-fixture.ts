// 저자 검증기 테스트 공용 시드(스펙 §4·§5) — PGlite 실DB. authors 행(T1 컬럼 포함)·서재 논문 n편·
// paper_authors 링크·스냅샷을 한 호출로 심는다. 스냅샷 형상은 AuthorProfileSnapshot(schema.ts) 그대로.
import { authors, paperAuthors, papers, type AuthorProfileSnapshot, type AuthorPaperSnap } from "@/db/schema";
import type { TestDb } from "../helpers/db";

export const snapPaper = (over: Partial<AuthorPaperSnap> & Pick<AuthorPaperSnap, "s2Id">): AuthorPaperSnap => ({
  arxivId: null, title: `t-${over.s2Id}`, year: 2024, venue: null, citationCount: 10, ...over,
});

/** 스냅샷 한 벌 — topCited·recent에 같은 논문을 실어도 된다(결정 4 — 겹침은 양쪽 그대로). */
export function snapshotOf(over: Partial<AuthorProfileSnapshot> = {}): AuthorProfileSnapshot {
  return {
    fetchedAt: "2026-09-01T00:00:00.000Z", hIndex: 20, paperCount: 50, citationCount: 3000,
    truncated: false, topCited: [], recent: [], ...over,
  };
}

export type SeededAuthor = { id: string; slug: string; paperIds: string[] };

/**
 * 저자 1명 + 서재 논문 `papers`편(제목 `${slug}-p${i}` · arxivId `${slug}.${i}` · s2Id `s2-${slug}-${i}`).
 * `over`로 T1 컬럼(identityCheckedAt·profileSnapshot·verifyAttempts…)을 직접 세운다.
 */
export async function seedAuthor(
  db: TestDb,
  slug: string,
  opts: { papers?: number; s2AuthorId?: string | null; name?: string; over?: Partial<typeof authors.$inferInsert> } = {},
): Promise<SeededAuthor> {
  const n = opts.papers ?? 3;
  const [a] = await db.insert(authors).values({
    name: opts.name ?? slug, slug,
    s2AuthorId: opts.s2AuthorId === undefined ? `s2-${slug}` : opts.s2AuthorId,
    ...opts.over,
  }).returning({ id: authors.id });
  const paperIds: string[] = [];
  for (let i = 0; i < n; i++) {
    const [p] = await db.insert(papers).values({
      title: `${slug}-p${i}`, status: "ready", arxivId: `${slug}.${i}`, s2Id: `s2-${slug}-${i}`,
      publicationDate: `${2020 + i}-01-01`, venue: i === 0 ? "NeurIPS" : null,
    }).returning({ id: papers.id });
    await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: i, affiliation: i === 0 ? "Uni X" : null });
    paperIds.push(p.id);
  }
  return { id: a.id, slug, paperIds: paperIds.sort() };
}

/** 서재 논문 s2Id로 스냅샷을 만든다(겹침 k/N 조작용) — `hit`편은 topCited에 실린다. */
export function snapshotHitting(slug: string, hit: number, over: Partial<AuthorProfileSnapshot> = {}): AuthorProfileSnapshot {
  const topCited = Array.from({ length: hit }, (_, i) => snapPaper({ s2Id: `s2-${slug}-${i}`, title: `${slug}-p${i}` }));
  return snapshotOf({ topCited, recent: [snapPaper({ s2Id: "s2-outside-1", title: "Outside Paper", year: 2026 })], ...over });
}
