import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs } from "@/db/schema";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";

// compile-time check: both prod and test drizzle instances satisfy Db
const _dbCheck: Db = null as unknown as Awaited<ReturnType<typeof createTestDb>>;
void _dbCheck;

describe("schema", () => {
  it("papers 기본값(kind=uploaded, status=processing)으로 삽입된다", async () => {
    const db = await createTestDb();
    const [row] = await db.insert(papers).values({}).returning();
    expect(row.kind).toBe("uploaded");
    expect(row.status).toBe("processing");
  });

  it("ingest_jobs가 paper를 참조한다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "extract" });
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, paper.id));
    expect(jobs).toHaveLength(1);
    expect(jobs[0].status).toBe("pending");
  });
});
