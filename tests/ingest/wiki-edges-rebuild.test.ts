import { describe, it, expect, vi } from "vitest";
import os from "node:os";
import { createTestDb } from "../helpers/db";
import { papers, wikiPages, wikiLinks, edges } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";

// generateWiki를 모킹해 위키 생성 자체는 건너뛰고, wiki 스텝이 말미에 엣지를 재계산하는지만 본다
vi.mock("@/wiki/generate", () => ({ generateWiki: vi.fn(async () => {}) }));

describe("wiki 스텝 말미 엣지 재계산 (그래프 2.0 §3.2 — 순서 버그 수리)", () => {
  it("위키 페이지가 이미 있으면 wiki 스텝 후 공동참조 엣지가 생긴다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await db.insert(wikiPages).values([
      { slug: "paper-a", type: "paper", title: "A", content: "x", paperId: a.id, history: [] },
      { slug: "paper-b", type: "paper", title: "B", content: "x", paperId: b.id, history: [] },
    ]);
    await db.insert(wikiLinks).values([
      { fromSlug: "paper-a", toSlug: "transformer" },
      { fromSlug: "paper-b", toSlug: "transformer" },
    ]);
    const steps = makeSteps({
      extractPdf: vi.fn(), resolve: vi.fn(), citations: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(),
      references: vi.fn(async () => []),
      storageDir: os.tmpdir(),
    });
    await steps.wiki(db, a.id);
    const rows = await db.select().from(edges);
    expect(rows).toHaveLength(1);
    expect(rows[0].type).toBe("wiki");
    expect(rows[0].weight).toBe(1);
  });
});
