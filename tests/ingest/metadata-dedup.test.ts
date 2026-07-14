import { describe, it, expect, vi } from "vitest";
import os from "node:os";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs, highlights } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";
import type { PaperMeta } from "@/ingest/semantic-scholar";

const META: PaperMeta = {
  s2Id: "s2-tr", title: "Attention Is All You Need", abstract: "a", venue: "NeurIPS",
  publicationDate: "2017-06-12", arxivId: "1706.03762", authors: [],
  citationCount: null, influentialCitationCount: null, referenceCount: null,
  fieldsOfStudy: [], tldr: null, doi: null, openAccessPdfUrl: null,
};

function stepsResolving(meta: PaperMeta | null) {
  return makeSteps({
    extractPdf: vi.fn(), citations: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), references: vi.fn(),
    resolve: vi.fn(async () => meta),
    storageDir: os.tmpdir(),
  });
}

describe("metadata 병합 승격 (TODO(dup) 해소 — 그래프 2.0 선행)", () => {
  it("해석된 arxivId가 기존 논문 것이면 새 행을 기존으로 병합하고 파이프라인을 끝낸다", async () => {
    const db = await createTestDb();
    const [existing] = await db
      .insert(papers)
      .values({ title: "Transformer(코퍼스)", arxivId: "1706.03762", status: "ready", corpusAxis: "impact", fullText: "기존 본문" })
      .returning();
    const [uploaded] = await db.insert(papers).values({ title: null, firstPage: "x", fullText: "업로드 본문" }).returning();
    await db.insert(highlights).values({ paperId: uploaded.id, page: 1, position: {}, selectedText: "주석" });

    const steps = stepsResolving(META);
    await steps.metadata(db, uploaded.id);

    expect(await db.select().from(papers).where(eq(papers.id, uploaded.id))).toHaveLength(0); // 새 행 흡수됨
    const [hl] = await db.select().from(highlights);
    expect(hl.paperId).toBe(existing.id); // 주석은 기존 논문으로
    expect(await db.select().from(ingestJobs)).toHaveLength(0); // embed 등 후속 잡 미생성
    const [kept] = await db.select().from(papers).where(eq(papers.id, existing.id));
    expect(kept.status).toBe("ready"); // 기존 논문 무손상
  });

  it("중복이 아니면 기존 동작 그대로 (ready + embed 큐잉)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x" }).returning();
    const steps = stepsResolving(META);
    await steps.metadata(db, p.id);
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.status).toBe("ready");
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "embed"));
    expect(jobs).toHaveLength(1);
  });
});
