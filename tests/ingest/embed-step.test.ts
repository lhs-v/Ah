import { describe, it, expect, vi } from "vitest";
import os from "node:os";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs, embeddings } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";

describe("embed step", () => {
  it("논문 본문을 임베딩해 저장하고 reception 잡을 enqueue한다", async () => {
    const db = await createTestDb();
    const [paper] = await db
      .insert(papers)
      .values({ title: "T", abstract: "abs text", fullText: "body text" })
      .returning();
    const embedFn = vi.fn(async () => [0.1, 0.2, 0.3]);
    const steps = makeSteps({ extractPdf: vi.fn(), resolve: vi.fn(), citations: vi.fn(), references: vi.fn(), embed: embedFn, fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), storageDir: os.tmpdir() });
    await steps.embed(db, paper.id);
    expect(embedFn).toHaveBeenCalledOnce();
    expect((embedFn.mock.calls as unknown as [string[]][])[0][0]).toContain("abs text"); // 초록 우선
    const rows = await db.select().from(embeddings).where(eq(embeddings.paperId, paper.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].vector).toEqual([0.1, 0.2, 0.3]);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "reception"));
    expect(jobs).toHaveLength(1);
  });

  it("초록이 없으면 fullText로 임베딩한다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ title: "T", fullText: "only body" }).returning();
    const embedFn = vi.fn(async () => [1]);
    const steps = makeSteps({ extractPdf: vi.fn(), resolve: vi.fn(), citations: vi.fn(), references: vi.fn(), embed: embedFn, fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), storageDir: os.tmpdir() });
    await steps.embed(db, paper.id);
    expect((embedFn.mock.calls as unknown as [string[]][])[0][0]).toContain("only body");
  });

  it("임베딩할 텍스트가 전혀 없으면(초록·본문·제목 모두 없음) 저장 없이 reception으로 넘어간다 — 제목만 있으면 제목(2026-11-25 서지만 있는 논문 — tests/ingest/no-pdf.test.ts)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ title: null }).returning();
    const embedFn = vi.fn(async () => [1]);
    const steps = makeSteps({ extractPdf: vi.fn(), resolve: vi.fn(), citations: vi.fn(), references: vi.fn(), embed: embedFn, fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), storageDir: os.tmpdir() });
    await steps.embed(db, paper.id);
    expect(embedFn).not.toHaveBeenCalled();
    const rows = await db.select().from(embeddings).where(eq(embeddings.paperId, paper.id));
    expect(rows).toHaveLength(0);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "reception"));
    expect(jobs).toHaveLength(1);
  });

  it("paper가 없으면 throw", async () => {
    const db = await createTestDb();
    const { randomUUID } = await import("node:crypto");
    const steps = makeSteps({ extractPdf: vi.fn(), resolve: vi.fn(), citations: vi.fn(), references: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), storageDir: os.tmpdir() });
    await expect(steps.embed(db, randomUUID())).rejects.toThrow(/not found/);
  });
});
