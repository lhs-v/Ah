/**
 * graph 스텝의 순서 보장 — semantic 엣지가 먼저, 증분 인용 계산이 뒤(steps.ts graph 주석). 인용 계산이 던지면 스텝은
 * 던지지만(재시도 경로로 간다) 엣지는 이미 써져 있어야 한다. `@/citations/build`를 통째로 목으로 갈아끼우므로
 * graph-step.test.ts(실물 인용 계산을 보는 it)와 파일을 나눴다 — 같은 파일이면 목이 섞인다.
 */
import { describe, it, expect, vi } from "vitest";
import os from "node:os";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, citations, edges } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";
import { upsertEmbedding } from "@/embeddings/store";
import { buildCitationsForPaper } from "@/citations/build";

vi.mock("@/citations/build", async (importOriginal) => {
  const m = await importOriginal<typeof import("@/citations/build")>();
  return { ...m, buildCitationsForPaper: vi.fn(async () => { throw new Error("citations down"); }) };
});

function steps() {
  return makeSteps({
    extractPdf: vi.fn(), resolve: vi.fn(), citations: vi.fn(), references: vi.fn(), embed: vi.fn(),
    fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(),
    storageDir: os.tmpdir(),
  });
}

describe("graph 스텝 — 순서", () => {
  it("인용 계산이 던지면 스텝은 던지지만(재시도) semantic 엣지는 이미 써져 있다", async () => {
    const db = await createTestDb();
    const [old] = await db.insert(papers).values({ title: "Old", publicationDate: "2017-06", status: "ready" }).returning();
    const [fresh] = await db.insert(papers).values({ title: "Fresh", publicationDate: "2020-06", status: "ready" }).returning();
    await upsertEmbedding(db, old.id, "m", [1, 0, 0]);
    await upsertEmbedding(db, fresh.id, "m", [0.95, 0.05, 0]); // 매우 유사

    await expect(steps().graph(db, fresh.id)).rejects.toThrow("citations down");

    expect(vi.mocked(buildCitationsForPaper)).toHaveBeenCalledWith(db, fresh.id);
    expect(await db.select().from(edges).where(eq(edges.type, "semantic"))).toHaveLength(1);
    expect(await db.select().from(citations)).toHaveLength(0);
  });
});
