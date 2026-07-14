import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs, highlights, paperReferences, areas, tasks, paperTasks, methods, paperMethods, paperRepos, paperArtifacts } from "@/db/schema";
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

describe("plan D-2a schema", () => {
  it("papers 계량·paper_references 실체 컬럼이 존재한다 (D-2a §2.1·§2.3)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      citationCount: 120000, influentialCitationCount: 9000, referenceCount: 40,
      fieldsOfStudy: ["Computer Science"], tldr: "요약", doi: "10.1/x",
      openAccessPdfUrl: "https://x/pdf", citationYears: { 2018: 100, 2019: 900 },
      s2FetchedAt: new Date(),
    }).returning();
    expect(p.citationCount).toBe(120000);
    expect(p.citationYears).toEqual({ 2018: 100, 2019: 900 });
    const [r] = await db.insert(paperReferences).values({
      paperId: p.id, citedS2Id: "abc", citedTitle: "Layer Normalization", citedYear: 2016,
      citedAuthors: ["J. Ba", "J. Kiros", "G. Hinton"], citedCitationCount: 30000,
      citedOpenAccessPdfUrl: null, citedDoi: null,
    }).returning();
    expect(r.citedTitle).toBe("Layer Normalization");
  });
});

describe("plan 2 schema", () => {
  it("papers.pages에 페이지 배열을 저장/복원한다", async () => {
    const db = await createTestDb();
    const [row] = await db.insert(papers).values({ pages: ["p1 text", "p2 text"] }).returning();
    expect(row.pages).toEqual(["p1 text", "p2 text"]);
  });

  it("highlights가 paper에 속하고 코멘트는 선택이다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    const [h] = await db
      .insert(highlights)
      .values({ paperId: paper.id, page: 3, position: { rects: [] }, selectedText: "attention is all you need" })
      .returning();
    expect(h.comment).toBeNull();
    expect(h.page).toBe(3);
  });

  it("paper 삭제 시 highlights도 cascade 삭제된다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    await db.insert(highlights).values({ paperId: paper.id, page: 1, position: {}, selectedText: "x" });
    await db.delete(papers).where(eq(papers.id, paper.id));
    expect(await db.select().from(highlights)).toHaveLength(0);
  });
});

describe("CWC 테이블 (E-1 §2)", () => {
  it("tasks·paperTasks·methods·paperRepos·paperArtifacts 왕복", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "1706.03762" }).returning();
    await db.insert(areas).values({ cwcId: "6", name: "Audio" });
    const [task] = await db.insert(tasks).values({
      cwcId: "259", name: "Audio Classification", slug: "audio-classification",
      areaCwcId: "6", level: 0, cwcPaperCount: 63,
    }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: task.id, isPrimary: true });
    const [m] = await db.insert(methods).values({
      cwcId: "50", name: "Attention", slug: "attention", origin: "cwc", status: "active",
      introducedYear: 2017, sourcePaperArxivId: "1706.03762",
    }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id, source: "cwc" });
    await db.insert(paperRepos).values({
      paperId: p.id, url: "https://github.com/tensorflow/tensor2tensor",
      owner: "tensorflow", name: "tensor2tensor", stars: 16826, isOfficial: true,
    });
    await db.insert(paperArtifacts).values({
      paperId: p.id, kind: "model", hfId: "org/model-x", url: "https://huggingface.co/org/model-x",
      raw: { anything: true },
    });
    await db.update(papers).set({
      cwcId: "755", thumbnailUrl: "/t.jpg", trendingScore: 1.5,
      bestRank: 3, bestMetric: "BLEU", benchmarkDataset: "WMT14", cwcFetchedAt: new Date(),
    }).where(eq(papers.id, p.id));
    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(got.cwcId).toBe("755");
    expect(got.bestRank).toBe(3);
    const pt = await db.select().from(paperTasks);
    expect(pt[0].isPrimary).toBe(true);
    const ar = await db.select().from(paperArtifacts);
    expect(ar[0].raw).toEqual({ anything: true });
  });
});
