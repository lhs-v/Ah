import { eq, isNull, sql as dsql } from "drizzle-orm";
import { papers, paperReferences, paperReception, paperAuthors } from "@/db/schema";
import type { Db } from "@/db/client";
import { resolveAuthor } from "./authors";
import type { PaperMeta, ReferenceItem, ReceptionItem } from "./semantic-scholar";

export type HarvestDeps = {
  paper: (s2Id: string) => Promise<PaperMeta | null>; // /paper/{s2Id}?fields=FIELDS
  references: (s2Id: string) => Promise<ReferenceItem[]>;
  reception: (s2Id: string, limit: number) => Promise<ReceptionItem[]>;
  years: (s2Id: string) => Promise<Record<string, number>>;
  paceMs: number; // 1100 운영 / 0 테스트
};
export type HarvestReport = {
  done: number;
  skipped: number;
  failed: { id: string; error: string }[];
  remaining: number;
};
const RECEPTION_LIMIT = 30;

/** 한 논문의 S2 전량 재수확(§2.5) — 멱등(전량 교체·덮어쓰기). */
export async function harvestPaper(db: Db, deps: HarvestDeps, paperId: string): Promise<void> {
  const [p] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!p?.s2Id) throw new Error("no s2Id");
  const meta = await deps.paper(p.s2Id);
  if (!meta) throw new Error("S2 paper miss");
  await db
    .update(papers)
    .set({
      citationCount: meta.citationCount,
      influentialCitationCount: meta.influentialCitationCount,
      referenceCount: meta.referenceCount,
      fieldsOfStudy: meta.fieldsOfStudy,
      tldr: meta.tldr,
      doi: meta.doi,
      openAccessPdfUrl: meta.openAccessPdfUrl,
      venue: meta.venue ?? p.venue,
      publicationDate: meta.publicationDate ?? p.publicationDate,
      s2FetchedAt: new Date(),
    })
    .where(eq(papers.id, paperId));
  // 저자 재구축(정체성 해소 — 레거시 병합은 resolveAuthor가 수행)
  const ids: string[] = [];
  for (const a of meta.authors) ids.push(await resolveAuthor(db, { name: a.name, authorId: a.authorId }));
  await db.delete(paperAuthors).where(eq(paperAuthors.paperId, paperId));
  for (const [i, a] of meta.authors.entries()) {
    await db
      .insert(paperAuthors)
      .values({ paperId, authorId: ids[i], position: i, affiliation: a.affiliation })
      .onConflictDoNothing();
  }
  const refs = await deps.references(p.s2Id);
  await db.transaction(async (tx) => {
    await tx.delete(paperReferences).where(eq(paperReferences.paperId, paperId));
    if (refs.length) await tx.insert(paperReferences).values(refs.map((r) => ({ ...r, paperId })));
  });
  const rec = await deps.reception(p.s2Id, RECEPTION_LIMIT);
  await db.transaction(async (tx) => {
    await tx.delete(paperReception).where(eq(paperReception.paperId, paperId));
    if (rec.length) await tx.insert(paperReception).values(rec.map((r) => ({ ...r, paperId })));
  });
  const years = await deps.years(p.s2Id);
  await db.update(papers).set({ citationYears: years }).where(eq(papers.id, paperId));
}

/** s2FetchedAt 오래된(null 우선) 순 limit개 — 커서 없이 재호출만으로 전량 순회(§2.5). */
export async function harvestBatch(db: Db, deps: HarvestDeps, limit: number): Promise<HarvestReport> {
  const targets = await db
    .select({ id: papers.id, s2Id: papers.s2Id })
    .from(papers)
    .orderBy(dsql`${papers.s2FetchedAt} asc nulls first`)
    .limit(limit);
  const report: HarvestReport = { done: 0, skipped: 0, failed: [], remaining: 0 };
  for (const t of targets) {
    if (!t.s2Id) {
      report.skipped++;
      continue;
    }
    try {
      await harvestPaper(db, deps, t.id);
      report.done++;
    } catch (e) {
      report.failed.push({ id: t.id, error: String(e).slice(0, 200) });
    }
    if (deps.paceMs) await new Promise((r) => setTimeout(r, deps.paceMs));
  }
  const [{ n }] = await db
    .select({ n: dsql<number>`count(*)::int` })
    .from(papers)
    .where(isNull(papers.s2FetchedAt));
  report.remaining = n;
  return report;
}
