import { and, eq, inArray } from "drizzle-orm";
import { ingestJobs, papers } from "@/db/schema";
import type { Db } from "@/db/client";

/** failed 잡을 처음부터 다시 시도한다. extract/metadata가 포함되면 논문을 processing으로 되돌린다. */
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
  if (failed.some((j) => j.step === "extract" || j.step === "metadata")) {
    await db.update(papers).set({ status: "processing" }).where(eq(papers.id, paperId));
  }
  return true;
}
