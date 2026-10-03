import { describe, it, expect, vi } from "vitest";
import os from "node:os";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, citations, edges } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";
import { upsertEmbedding } from "@/embeddings/store";

function steps() {
  return makeSteps({
    extractPdf: vi.fn(), resolve: vi.fn(), citations: vi.fn(), references: vi.fn(), embed: vi.fn(),
    fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(),
    storageDir: os.tmpdir(),
  });
}

describe("graph 스텝", () => {
  it("새 논문의 서재 안 인용 쌍을 증분 계산하고 semantic 엣지도 다시 잰다", async () => {
    const db = await createTestDb();
    const [old] = await db.insert(papers).values({
      title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready",
    }).returning();
    const [fresh] = await db.insert(papers).values({
      title: "New LLM", publicationDate: "2020-06", status: "ready",
      fullText: [
        "3 Method",
        "We adopt the attention of [1].",
        "References",
        "[1] A. Vaswani et al. Attention is all you need. arXiv:1706.03762, 2017.",
      ].join("\n"),
    }).returning();
    await upsertEmbedding(db, old.id, "m", [1, 0, 0]);
    await upsertEmbedding(db, fresh.id, "m", [0.95, 0.05, 0]); // 매우 유사

    await steps().graph(db, fresh.id);

    const rows = await db.select().from(citations);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ citingId: fresh.id, citedId: old.id, status: "auto" });
    // rebuildEdgesForPaper도 돌았다 — 유사 임베딩 쌍의 semantic 엣지(tests/graph/edges.test.ts와 같은 확인)
    const sem = await db.select().from(edges).where(eq(edges.type, "semantic"));
    expect(sem).toHaveLength(1);
  });
});
