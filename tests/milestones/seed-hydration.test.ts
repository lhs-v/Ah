import { describe, it, expect } from "vitest";
import { eq, and, inArray } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { seedMilestones, MILESTONES } from "@/milestones/seed";
import { papers, ingestJobs } from "@/db/schema";

const withArxiv = MILESTONES.filter((m) => m.arxivId).length;

describe("seedMilestones 실물화 enqueue", () => {
  it("arxivId 있고 pdfPath 없는 이정표에 fetch_pdf 잡을 넣는다", async () => {
    const db = await createTestDb();
    await seedMilestones(db);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "fetch_pdf"));
    expect(jobs.length).toBe(withArxiv);
  });

  it("arxivId 없는 이정표엔 fetch_pdf 잡을 넣지 않는다", async () => {
    const db = await createTestDb();
    await seedMilestones(db);
    const noArxiv = await db.select().from(papers).where(and(eq(papers.kind, "milestone")));
    const noArxivIds = noArxiv.filter((p) => !p.arxivId).map((p) => p.id);
    // 초기 이정표(튜링 등)는 arXiv 이전 시대라 arxivId가 없다 — 이 케이스가 존재함을 명시적으로 보장
    expect(noArxivIds.length).toBeGreaterThan(0);
    const jobs = await db.select().from(ingestJobs).where(inArray(ingestJobs.paperId, noArxivIds));
    expect(jobs.length).toBe(0);
  });

  it("재실행해도 fetch_pdf 잡이 중복 생성되지 않는다 (idempotent)", async () => {
    const db = await createTestDb();
    await seedMilestones(db);
    await seedMilestones(db);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "fetch_pdf"));
    expect(jobs.length).toBe(withArxiv);
  });

  it("pdfPath가 이미 있으면 fetch_pdf 잡을 넣지 않는다", async () => {
    const db = await createTestDb();
    await seedMilestones(db);
    await db.update(papers).set({ pdfPath: "/tmp/x.pdf" }).where(eq(papers.kind, "milestone"));
    await db.delete(ingestJobs);
    await seedMilestones(db);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "fetch_pdf"));
    expect(jobs.length).toBe(0);
  });
});
