import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs, paperAuthors, authors } from "@/db/schema";
import { runNextJob, resetStaleJobs, type StepRegistry } from "@/ingest/queue";
import { makeSteps } from "@/ingest/steps";
import { eq } from "drizzle-orm";
import type { PaperMeta } from "@/ingest/semantic-scholar";

const META: PaperMeta = {
  s2Id: "abc",
  title: "Attention Is All You Need",
  abstract: "abs",
  venue: "NeurIPS",
  publicationDate: "2017-06-12",
  arxivId: "1706.03762",
  authors: [{ name: "Ashish Vaswani", affiliation: "Google Brain" }],
};

describe("runNextJob", () => {
  it("pending 잡이 없으면 false", async () => {
    const db = await createTestDb();
    expect(await runNextJob(db, {} as StepRegistry)).toBe(false);
  });

  it("스텝 성공 시 잡을 done으로 만든다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "extract" });
    const registry: StepRegistry = { extract: vi.fn(async () => {}), metadata: vi.fn(async () => {}), reception: vi.fn(async () => {}), wiki: vi.fn(async () => {}) };
    expect(await runNextJob(db, registry)).toBe(true);
    const [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("done");
    expect(registry.extract).toHaveBeenCalledWith(db, paper.id);
  });

  it("스텝 실패 시 pending으로 되돌리고, 3회 실패하면 failed + 논문도 failed", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "extract" });
    const registry: StepRegistry = {
      extract: vi.fn(async () => { throw new Error("boom"); }),
      metadata: vi.fn(async () => {}),
      reception: vi.fn(async () => {}),
      wiki: vi.fn(async () => {}),
    };
    await runNextJob(db, registry);
    let [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("pending");
    expect(job.attempts).toBe(1);
    await runNextJob(db, registry);
    await runNextJob(db, registry);
    [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("boom");
    const [p] = await db.select().from(papers);
    expect(p.status).toBe("failed");
  });
});

describe("resetStaleJobs", () => {
  it("running 상태로 남은 잡을 pending으로 되돌린다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "extract", status: "running" });
    await resetStaleJobs(db);
    const [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("pending");
  });
});

describe("extract step", () => {
  it("metadata 잡을 정확히 하나만 큐에 넣는다", async () => {
    const db = await createTestDb();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-queue-test-"));
    const pdfPath = path.join(dir, "test.pdf");
    fs.writeFileSync(pdfPath, "%PDF-fake");
    const [paper] = await db.insert(papers).values({ pdfPath }).returning();
    const steps = makeSteps({
      extractPdf: vi.fn(async () => ({ firstPage: "x", fullText: "y", pages: ["y"] })),
      resolve: vi.fn(async () => null),
    });
    await steps.extract(db, paper.id);
    const jobs = await db.select().from(ingestJobs);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].step).toBe("metadata");
    expect(jobs[0].status).toBe("pending");
  });
});

describe("metadata step", () => {
  it("resolve 성공 시 논문을 ready로 만들고 저자를 저장한다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ firstPage: "whatever" }).returning();
    const steps = makeSteps({ resolve: vi.fn(async () => META), extractPdf: vi.fn() });
    await steps.metadata(db, paper.id);
    const [p] = await db.select().from(papers);
    expect(p.status).toBe("ready");
    expect(p.title).toBe("Attention Is All You Need");
    expect(p.venue).toBe("NeurIPS");
    const pa = await db.select().from(paperAuthors).where(eq(paperAuthors.paperId, paper.id));
    expect(pa).toHaveLength(1);
    expect(pa[0].affiliation).toBe("Google Brain");
    const [a] = await db.select().from(authors);
    expect(a.name).toBe("Ashish Vaswani");
  });

  it("resolve 실패 시 needs_review", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ firstPage: "x" }).returning();
    const steps = makeSteps({ resolve: vi.fn(async () => null), extractPdf: vi.fn() });
    await steps.metadata(db, paper.id);
    const [p] = await db.select().from(papers);
    expect(p.status).toBe("needs_review");
  });

  it("논문이 없으면 not found 에러", async () => {
    const db = await createTestDb();
    const steps = makeSteps({ resolve: vi.fn(async () => META), extractPdf: vi.fn() });
    await expect(steps.metadata(db, randomUUID())).rejects.toThrow(/not found/);
  });

  it("재실행돼도 저자가 중복 저장되지 않는다 (재시도 안전성)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ firstPage: "x" }).returning();
    const steps = makeSteps({ resolve: vi.fn(async () => META), extractPdf: vi.fn() });
    await steps.metadata(db, paper.id);
    await steps.metadata(db, paper.id);
    const pa = await db.select().from(paperAuthors).where(eq(paperAuthors.paperId, paper.id));
    expect(pa).toHaveLength(1);
    const allAuthors = await db.select().from(authors);
    expect(allAuthors).toHaveLength(1);
  });
});
