import { eq, asc } from "drizzle-orm";
import { ingestJobs, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { steps } from "./steps";

export type StepRegistry = Record<"extract" | "metadata" | "reception" | "wiki", (db: Db, paperId: string) => Promise<void>>;

const MAX_ATTEMPTS = 3;

// Single-process app: any job still "running" at startup is definitionally stale
// (the previous process died mid-step). Reset them so they get retried.
export async function resetStaleJobs(db: Db): Promise<void> {
  await db.update(ingestJobs).set({ status: "pending" }).where(eq(ingestJobs.status, "running"));
}

export async function runNextJob(db: Db, registry: StepRegistry = steps): Promise<boolean> {
  const [job] = await db
    .select()
    .from(ingestJobs)
    .where(eq(ingestJobs.status, "pending"))
    .orderBy(asc(ingestJobs.createdAt))
    .limit(1);
  if (!job) return false;

  const attempts = job.attempts + 1;
  await db.update(ingestJobs).set({ status: "running", attempts }).where(eq(ingestJobs.id, job.id));
  try {
    await registry[job.step](db, job.paperId);
    await db.update(ingestJobs).set({ status: "done" }).where(eq(ingestJobs.id, job.id));
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    if (attempts >= MAX_ATTEMPTS) {
      await db.update(ingestJobs).set({ status: "failed", error }).where(eq(ingestJobs.id, job.id));
      await db.update(papers).set({ status: "failed" }).where(eq(papers.id, job.paperId));
    } else {
      await db.update(ingestJobs).set({ status: "pending", error }).where(eq(ingestJobs.id, job.id));
    }
  }
  return true;
}
