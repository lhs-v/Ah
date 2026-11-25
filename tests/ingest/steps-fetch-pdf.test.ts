import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { makeSteps } from "@/ingest/steps";
import { papers, ingestJobs } from "@/db/schema";

function makeDeps(overrides: Partial<Parameters<typeof makeSteps>[0]> = {}) {
  return {
    extractPdf: vi.fn(),
    resolve: vi.fn(),
    citations: vi.fn(),
    references: vi.fn(),
    embed: vi.fn(),
    fetchPdf: vi.fn().mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46])),
    fetchPdfUrl: vi.fn().mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46])),
    storageDir: fs.mkdtempSync(path.join(os.tmpdir(), "pw-fetch-")),
    ...overrides,
  };
}

describe("fetch_pdf 스텝", () => {
  it("pdfPath 없으면 다운로드→pdfPath 저장→extract enqueue", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ kind: "external", arxivId: "2005.14165", status: "ready" })
      .returning();
    const deps = makeDeps();
    const steps = makeSteps(deps);
    await steps.fetch_pdf(db, p.id);
    expect(deps.fetchPdf).toHaveBeenCalledWith("2005.14165");
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.pdfPath).toBeTruthy();
    expect(fs.existsSync(after.pdfPath!)).toBe(true);
    expect(after.status).toBe("processing"); // seed의 ready → 실물화 중 processing으로 되돌림
    const [job] = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, p.id));
    expect(job.step).toBe("extract");
  });

  it("pdfPath 이미 있으면 다운로드 스킵하고 extract만 enqueue", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ kind: "external", arxivId: "2005.14165", pdfPath: "/tmp/already.pdf" })
      .returning();
    const deps = makeDeps();
    await makeSteps(deps).fetch_pdf(db, p.id);
    expect(deps.fetchPdf).not.toHaveBeenCalled();
    const [job] = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, p.id));
    expect(job.step).toBe("extract");
  });

  it("arxivId 없고 openAccessPdfUrl도 없으면 서지만 있는 논문(no_open_pdf)으로 적고 metadata로 잇는다 — 던지지 않는다(2026-11-25)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "external" }).returning();
    await makeSteps(makeDeps()).fetch_pdf(db, p.id);
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.noPdfReason).toBe("no_open_pdf");
    const [job] = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, p.id));
    expect(job.step).toBe("metadata");
  });

  it("arxivId null·openAccessPdfUrl 보유 → fetchPdfUrl 경로로 저장·extract 큐잉", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ kind: "external", arxivId: null, openAccessPdfUrl: "https://oa.example.com/paper.pdf", status: "processing" })
      .returning();
    const deps = makeDeps();
    const steps = makeSteps(deps);
    await steps.fetch_pdf(db, p.id);
    expect(deps.fetchPdfUrl).toHaveBeenCalledWith("https://oa.example.com/paper.pdf");
    expect(deps.fetchPdf).not.toHaveBeenCalled();
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.pdfPath).toBeTruthy();
    expect(fs.existsSync(after.pdfPath!)).toBe(true);
    const [job] = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, p.id));
    expect(job.step).toBe("extract");
  });

  it("arxivId 있으면 fetchPdf 우선(openAccessPdfUrl 무시)", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ kind: "external", arxivId: "2005.14165", openAccessPdfUrl: "https://oa.example.com/paper.pdf", status: "processing" })
      .returning();
    const deps = makeDeps();
    const steps = makeSteps(deps);
    await steps.fetch_pdf(db, p.id);
    expect(deps.fetchPdf).toHaveBeenCalledWith("2005.14165");
    expect(deps.fetchPdfUrl).not.toHaveBeenCalled();
    const [job] = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, p.id));
    expect(job.step).toBe("extract");
  });
});
