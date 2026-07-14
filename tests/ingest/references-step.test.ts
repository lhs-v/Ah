import { describe, it, expect, vi } from "vitest";
import os from "node:os";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs, paperReferences } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";

const REFS = [
  { citedS2Id: "s2-transformer", citedArxivId: "1706.03762", intent: "methodology", intents: ["methodology"], isInfluential: true,
    citedTitle: null, citedYear: null, citedAuthors: [], citedCitationCount: null, citedOpenAccessPdfUrl: null, citedDoi: null },
  { citedS2Id: "s2-resnet", citedArxivId: null, intent: null, intents: [], isInfluential: false,
    citedTitle: null, citedYear: null, citedAuthors: [], citedCitationCount: null, citedOpenAccessPdfUrl: null, citedDoi: null },
];

function stepsWith(referencesFn: (s2Id: string) => Promise<typeof REFS>) {
  return makeSteps({
    extractPdf: vi.fn(), resolve: vi.fn(), citations: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(),
    references: vi.fn(referencesFn),
    storageDir: os.tmpdir(),
  });
}

describe("references 스텝", () => {
  it("s2Id가 있으면 참고문헌을 전량 교체 저장하고 graph를 큐잉한다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "GPT-3", s2Id: "s2-gpt3" }).returning();
    // 재실행 안전(전량 교체) 검증용 기존 행
    await db.insert(paperReferences).values({ paperId: p.id, citedS2Id: "stale" });
    const steps = stepsWith(async () => REFS);
    await steps.references(db, p.id);
    const rows = await db.select().from(paperReferences).where(eq(paperReferences.paperId, p.id));
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.citedS2Id).sort()).toEqual(["s2-resnet", "s2-transformer"]);
    const inf = rows.find((r) => r.isInfluential);
    expect(inf).toBeTruthy();
    expect(inf!.intents).toEqual(["methodology"]);
    expect(rows.find((r) => !r.isInfluential)!.intents).toEqual([]);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "graph"));
    expect(jobs).toHaveLength(1);
  });

  it("s2Id가 없으면 수집 없이 graph만 큐잉한다 (needs_review 논문 통과)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "NoS2" }).returning();
    const fn = vi.fn(async () => REFS);
    const steps = stepsWith(fn);
    await steps.references(db, p.id);
    expect(fn).not.toHaveBeenCalled();
    expect(await db.select().from(paperReferences)).toHaveLength(0);
    expect(await db.select().from(ingestJobs).where(eq(ingestJobs.step, "graph"))).toHaveLength(1);
  });
});

describe("reception 스텝 재배선", () => {
  it("reception의 다음 스텝은 이제 references다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    const steps = makeSteps({
      extractPdf: vi.fn(), resolve: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), references: vi.fn(),
      citations: vi.fn(async () => []),
      storageDir: os.tmpdir(),
    });
    await steps.reception(db, p.id);
    const jobs = await db.select().from(ingestJobs);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].step).toBe("references");
  });
});
