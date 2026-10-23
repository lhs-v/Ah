import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import fs from "node:fs";
import path from "node:path";
import { papers, ingestJobs, highlights, paperReferences, areas, tasks, paperTasks, methods, paperMethods, paperRepos, paperArtifacts, paperCitationHistory } from "@/db/schema";
import { eq, sql as dsql } from "drizzle-orm";
import { recordCitationCount } from "@/ingest/citation-history";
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
      openAccessPdfUrl: "https://x/pdf",
      s2FetchedAt: new Date(),
    }).returning();
    expect(p.citationCount).toBe(120000);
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

// 혜성 2묶음 A(0072): 인용 수 관측 이력 — repo_star_history와 같은 꼴(pk 논문·시각) + 논문 FK cascade + 백필(추가 전용).
describe("paper_citation_history (0072)", () => {
  it("표가 있고 (paper_id, observed_at) pk · 논문 삭제 시 cascade", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    const day = new Date("2026-10-20T00:00:00Z");
    await db.insert(paperCitationHistory).values({ paperId: p.id, observedAt: day, citationCount: 10 });
    await expect(db.insert(paperCitationHistory).values({ paperId: p.id, observedAt: day, citationCount: 11 })).rejects.toThrow();
    await db.delete(papers).where(eq(papers.id, p.id));
    expect(await db.select().from(paperCitationHistory)).toEqual([]);
  });

  it("recordCitationCount — 같은 날 두 번이면 덮어쓰고 null은 점을 남기지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await recordCitationCount(db, p.id, 10, new Date("2026-10-20T01:00:00Z"));
    await recordCitationCount(db, p.id, 12, new Date("2026-10-20T23:00:00Z"));
    await recordCitationCount(db, p.id, null, new Date("2026-10-21T01:00:00Z"));
    const rows = await db.select().from(paperCitationHistory);
    expect(rows.map((r) => [r.observedAt.toISOString(), r.citationCount])).toEqual([["2026-10-20T00:00:00.000Z", 12]]);
  });

  it("0072 백필 — citation_count 있는 논문만, s2_fetched_at(없으면 created_at)의 날로 한 점", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", citationCount: 50, s2FetchedAt: new Date("2026-10-01T15:00:00Z") }).returning();
    const [b] = await db.insert(papers).values({ title: "B", citationCount: 7, createdAt: new Date("2026-09-02T08:00:00Z") }).returning();
    await db.insert(papers).values({ title: "C 미수확" });
    const file = fs.readFileSync(path.join(process.cwd(), "drizzle", "0072_paper_citation_history.sql"), "utf8");
    const backfill = file.split("--> statement-breakpoint").find((s) => s.includes("INSERT INTO"))!;
    await db.execute(dsql.raw(backfill));
    const rows = await db.select().from(paperCitationHistory);
    const byId = new Map(rows.map((r) => [r.paperId, [r.observedAt.toISOString(), r.citationCount]]));
    expect(rows).toHaveLength(2);
    expect(byId.get(a.id)).toEqual(["2026-10-01T00:00:00.000Z", 50]);
    expect(byId.get(b.id)).toEqual(["2026-09-02T00:00:00.000Z", 7]);
  });
});
