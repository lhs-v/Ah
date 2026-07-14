import { eq } from "drizzle-orm";
import { papers, paperReferences, citations } from "@/db/schema";
import type { Db } from "@/db/client";

export type RefState = "in_corpus" | "collectable" | "info_only";
export type ReferenceRow = {
  citedS2Id: string | null; citedArxivId: string | null;
  citedTitle: string | null; citedYear: number | null; citedAuthors: string[];
  citedCitationCount: number | null; citedOpenAccessPdfUrl: string | null;
  state: RefState;
  corpusPaperId: string | null;                       // in_corpus일 때
  tier: "load" | "nominal" | null; grade: number; mentionCount: number; // citations 동반(§3.4 팝오버 뱃지)
};

/** 논문의 참고문헌을 3상태로 (§3.1). 정렬: in_corpus → 나머지 인용수 내림차순(동률은 collectable 우선). */
export async function paperReferencesView(db: Db, paperId: string): Promise<ReferenceRow[]> {
  const refs = await db.select().from(paperReferences).where(eq(paperReferences.paperId, paperId));
  const corpus = await db.select({ id: papers.id, s2Id: papers.s2Id, arxivId: papers.arxivId }).from(papers);
  const byS2 = new Map(corpus.filter((p) => p.s2Id).map((p) => [p.s2Id!, p.id]));
  const byArxiv = new Map(corpus.filter((p) => p.arxivId).map((p) => [p.arxivId!, p.id]));
  const cites = await db.select().from(citations).where(eq(citations.citingId, paperId));
  const citeOf = new Map(cites.map((c) => [c.citedId, c]));
  const rows = refs.map((r) => {
    const matched = (r.citedS2Id && byS2.get(r.citedS2Id)) || (r.citedArxivId && byArxiv.get(r.citedArxivId)) || null;
    const c = matched ? citeOf.get(matched) : undefined;
    const sig = (c?.signals ?? {}) as Record<string, unknown>;
    const state: RefState = matched ? "in_corpus" : (r.citedArxivId || r.citedOpenAccessPdfUrl) ? "collectable" : "info_only";
    return {
      citedS2Id: r.citedS2Id, citedArxivId: r.citedArxivId, citedTitle: r.citedTitle, citedYear: r.citedYear,
      citedAuthors: r.citedAuthors ?? [], citedCitationCount: r.citedCitationCount,
      citedOpenAccessPdfUrl: r.citedOpenAccessPdfUrl, state,
      corpusPaperId: matched, tier: c?.tier ?? null, grade: c?.grade ?? 0,
      mentionCount: typeof sig.mentionCount === "number" ? sig.mentionCount : 0,
    };
  });
  const rank = { in_corpus: 0, collectable: 1, info_only: 2 } as const; // in_corpus → collectable → info_only, 같은 상태끼리는 인용수 내림차순
  return rows.sort((a, b) => rank[a.state] - rank[b.state]
    || (b.citedCitationCount ?? -1) - (a.citedCitationCount ?? -1));
}
