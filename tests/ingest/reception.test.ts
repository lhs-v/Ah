import { describe, it, expect, vi } from "vitest";
import os from "node:os";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs, paperReception } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";
import type { ReceptionItem } from "@/ingest/semantic-scholar";

const ITEMS: ReceptionItem[] = [
  { source: "s2_context", text: "We adopt [1].", intent: "methodology", isInfluential: true, citingTitle: "A", citingS2Id: "s2-a", citingArxivId: null, url: null },
  { source: "s2_context", text: "Building on [1].", intent: null, isInfluential: false, citingTitle: "B", citingS2Id: "s2-b", citingArxivId: "1", url: "https://arxiv.org/abs/1" },
];

function stepsWith(citations: (s2Id: string, limit: number) => Promise<ReceptionItem[]>) {
  return makeSteps({ extractPdf: vi.fn(), resolve: vi.fn(), citations, references: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), storageDir: os.tmpdir() });
}

describe("reception step", () => {
  it("s2Id가 있으면 컨텍스트를 저장하고 references 잡을 enqueue한다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ s2Id: "abc" }).returning();
    const citations = vi.fn(async () => ITEMS);
    await stepsWith(citations).reception(db, paper.id);
    expect(citations).toHaveBeenCalledWith("abc", 30);
    const rows = await db.select().from(paperReception);
    expect(rows).toHaveLength(2);
    // 신규 신호 컬럼이 실제로 저장되는지 (스프레드 저장 회귀 방지, §2.4)
    const influentialRow = rows.find((r) => r.isInfluential);
    expect(influentialRow).toBeTruthy();
    expect(rows.some((r) => r.isInfluential === false)).toBe(true);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "references"));
    expect(jobs).toHaveLength(1);
  });

  it("재실행해도 컨텍스트가 중복 저장되지 않는다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ s2Id: "abc" }).returning();
    const steps = stepsWith(vi.fn(async () => ITEMS));
    await steps.reception(db, paper.id);
    await steps.reception(db, paper.id);
    expect(await db.select().from(paperReception)).toHaveLength(2);
    const refsJobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "references"));
    expect(refsJobs).toHaveLength(2); // 재실행마다 enqueue — 단일 워커 + idempotent references라 허용
  });

  it("피인용 0편이면 묻지 않고 references로 넘어간다(2026-11-25 — 재수확과 한 규칙 harvest.ts receptionWanted)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ s2Id: "abc", citationCount: 0 }).returning();
    const citations = vi.fn(async () => ITEMS);
    await stepsWith(citations).reception(db, paper.id);
    expect(citations).not.toHaveBeenCalled();
    expect(await db.select().from(paperReception)).toHaveLength(0);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "references"));
    expect(jobs).toHaveLength(1);
  });

  it("s2Id가 없으면 수집 없이 references로 넘어간다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    const citations = vi.fn(async () => []);
    await stepsWith(citations).reception(db, paper.id);
    expect(citations).not.toHaveBeenCalled();
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "references"));
    expect(jobs).toHaveLength(1);
  });

  it("paper가 없으면 throw", async () => {
    const db = await createTestDb();
    const { randomUUID } = await import("node:crypto");
    await expect(stepsWith(vi.fn()).reception(db, randomUUID())).rejects.toThrow(/not found/);
  });
});
