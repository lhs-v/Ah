import { describe, it, expect, vi } from "vitest";
import os from "node:os";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs, paperReferences } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";
import type { ReferenceItem } from "@/ingest/semantic-scholar";

const REFS = [
  { citedS2Id: "s2-transformer", citedArxivId: "1706.03762", intent: "methodology", intents: ["methodology"], isInfluential: true,
    citedTitle: null, citedYear: null, citedAuthors: [], citedCitationCount: null, citedOpenAccessPdfUrl: null, citedDoi: null },
  { citedS2Id: "s2-resnet", citedArxivId: null, intent: null, intents: [], isInfluential: false,
    citedTitle: null, citedYear: null, citedAuthors: [], citedCitationCount: null, citedOpenAccessPdfUrl: null, citedDoi: null },
];

// §2.3 실체 필드를 담은 확장 ReferenceItem 목 — spread 저장이 실체를 운반함을 증명하는 회귀 방지 테스트.
// TDD 실패 단계 생략 이유: steps.ts references 스텝은 `{...i, paperId}` spread로 삽입하므로
// Task 2에서 ReferenceItem에 추가된 6필드와 Task 1에서 추가된 0009 컬럼이 이미 정합한다.
// 실패 단계 없이 즉시 통과하는 게 맞으며, 이 테스트는 향후 spread 제거 등 구현 변경을 잡기 위한 것이다.
const REFS_WITH_ENTITIES = [
  {
    citedS2Id: "s2-layernorm", citedArxivId: "1607.06450",
    intent: "methodology", intents: ["methodology"], isInfluential: true,
    citedTitle: "LayerNorm", citedYear: 2016,
    citedAuthors: ["A", "B", "C"],
    citedCitationCount: 30000,
    citedOpenAccessPdfUrl: "https://oa/layernorm",
    citedDoi: "10.2/y",
  },
];

function stepsWith(referencesFn: (s2Id: string) => Promise<ReferenceItem[]>) {
  return makeSteps({
    extractPdf: vi.fn(), resolve: vi.fn(), citations: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(),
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

  it("확장 ReferenceItem의 실체 필드(citedTitle·citedYear 등)가 paper_references 행에 영속된다 (§2.3 회귀 방지)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "Test", s2Id: "s2-test" }).returning();
    const steps = stepsWith(async () => REFS_WITH_ENTITIES);
    await steps.references(db, p.id);
    const rows = await db.select().from(paperReferences).where(eq(paperReferences.paperId, p.id));
    expect(rows).toHaveLength(1);
    const r = rows[0];
    expect(r.citedTitle).toBe("LayerNorm");
    expect(r.citedYear).toBe(2016);
    expect(r.citedAuthors).toEqual(["A", "B", "C"]);
    expect(r.citedCitationCount).toBe(30000);
    expect(r.citedOpenAccessPdfUrl).toBe("https://oa/layernorm");
    expect(r.citedDoi).toBe("10.2/y");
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
      extractPdf: vi.fn(), resolve: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), references: vi.fn(),
      citations: vi.fn(async () => []),
      storageDir: os.tmpdir(),
    });
    await steps.reception(db, p.id);
    const jobs = await db.select().from(ingestJobs);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].step).toBe("references");
  });
});
