import { eq, or } from "drizzle-orm";
import { papers, ingestJobs, type EntryBy, type EntryVia } from "@/db/schema";
import type { Db } from "@/db/client";

/** entry = 입장 경로(0068) — 없으면 인용 빈틈·그래프 "+ 수집"(gap_collect/user). 추천 묶음의 "+ 수집"은 recommend/user(2026-10-21 추천 스펙 §4). */
export type CollectInput = {
  s2Id?: string | null; arxivId?: string | null; title?: string | null; openAccessPdfUrl?: string | null;
  entry?: { via: EntryVia; by: EntryBy };
};
export type CollectResult = { result: "queued" | "exists" | "not_collectable"; paperId?: string };

/** 인용 따라 수집(§3.2): 중복이면 기존을 가리키고, 수집 가능하면 external 논문 + fetch_pdf 잡을 만든다.
 * PDF 원천은 arXiv 또는 S2 openAccessPdf뿐(§3.3 저작권). 제목은 스텁 — metadata 스텝이 S2로 확정한다. */
export async function collectPaper(db: Db, input: CollectInput): Promise<CollectResult> {
  const conds = [];
  if (input.arxivId) conds.push(eq(papers.arxivId, input.arxivId));
  if (input.s2Id) conds.push(eq(papers.s2Id, input.s2Id));
  if (conds.length) {
    const [dup] = await db.select({ id: papers.id }).from(papers).where(conds.length > 1 ? or(...conds) : conds[0]);
    if (dup) return { result: "exists", paperId: dup.id };
  }
  if (!input.arxivId && !input.openAccessPdfUrl) return { result: "not_collectable" };
  const [row] = await db.insert(papers).values({
    kind: "external", status: "processing",
    title: input.title ?? null, arxivId: input.arxivId ?? null, s2Id: input.s2Id ?? null,
    openAccessPdfUrl: input.openAccessPdfUrl ?? null,
    // 입장 경로(0068) — 이 함수의 소비처는 /api/papers/collect 하나이고, 그 API를 부르는 곳은 사람이 누르는 [+ 수집]
    // (collect-button·그래프 팝오버 → gap_collect · 홈 추천 묶음·/recommend → recommend)뿐이다.
    entryVia: input.entry?.via ?? "gap_collect", entryBy: input.entry?.by ?? "user",
  }).returning();
  await db.insert(ingestJobs).values({ paperId: row.id, step: "fetch_pdf" });
  return { result: "queued", paperId: row.id };
}
