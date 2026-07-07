import { and, eq, inArray } from "drizzle-orm";
import { ingestJobs, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { PAPER_CRITICAL_STEPS } from "./queue";

/** failed 잡을 처음부터 다시 시도한다. 본문 생성 스텝(fetch_pdf/extract/metadata)이 포함되면 논문을 processing으로 되돌린다. */
export async function retryPaper(db: Db, paperId: string): Promise<boolean> {
  const failed = await db
    .select()
    .from(ingestJobs)
    .where(and(eq(ingestJobs.paperId, paperId), eq(ingestJobs.status, "failed")));
  if (failed.length === 0) return false;
  await db
    .update(ingestJobs)
    .set({ status: "pending", attempts: 0, error: null, runAfter: new Date() })
    .where(inArray(ingestJobs.id, failed.map((j) => j.id)));
  if (failed.some((j) => PAPER_CRITICAL_STEPS.has(j.step))) {
    await db.update(papers).set({ status: "processing" }).where(eq(papers.id, paperId));
  }
  return true;
}
