import { describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, paperReferences, citations, ingestJobs, edges } from "@/db/schema";
import { backfillMissingReferences } from "@/ingest/backfill-references";

describe("backfillMissingReferences (일회성·idempotent — 잡 큐 밖: 위키 재생성 방지)", () => {
  it("s2Id 있고 references 없는 논문만 수집하고 엣지를 재계산한다 (wiki 잡 미생성)", async () => {
    const db = await createTestDb();
    const [gpt3] = await db.insert(papers).values({ title: "GPT-3", s2Id: "s2-gpt3" }).returning();
    const [tr] = await db.insert(papers).values({ title: "Transformer", arxivId: "1706.03762" }).returning();
    const fetchRefs = vi.fn(async () => [{ citedS2Id: null, citedArxivId: "1706.03762", intent: "methodology", intents: ["methodology"], isInfluential: false,
      citedTitle: null, citedYear: null, citedAuthors: [], citedCitationCount: null, citedOpenAccessPdfUrl: null, citedDoi: null }]);
    await db.insert(citations).values({
      citingId: gpt3.id, citedId: tr.id, tier: "load", grade: 3, origin: "local", status: "auto", signals: {},
    });
    const n = await backfillMissingReferences(db, fetchRefs);
    expect(n).toBe(1); // gpt3만 (tr은 s2Id 없음)
    expect(await db.select().from(paperReferences).where(eq(paperReferences.paperId, gpt3.id))).toHaveLength(1);
    // 07-18 단일 원천화: citation 캐시는 더 이상 파생되지 않는다(지도는 citations 직읽기) —
    // 백필의 rebuildEdgesForPaper는 semantic·wiki 전용으로 무해하게 동작
    expect(await db.select().from(edges).where(eq(edges.type, "citation"))).toHaveLength(0);
    expect(await db.select().from(ingestJobs)).toHaveLength(0); // 잡 큐 무접촉 — 위키 재생성 없음
  });

  it("이미 references가 있는 논문은 스킵한다 (idempotent)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", s2Id: "s2-p" }).returning();
    await db.insert(paperReferences).values({ paperId: p.id, citedS2Id: "x" });
    const fetchRefs = vi.fn(async () => []);
    const n = await backfillMissingReferences(db, fetchRefs);
    expect(n).toBe(0);
    expect(fetchRefs).not.toHaveBeenCalled();
  });

  it("references 잡이 pending인 논문은 스킵한다 (워커와 경합 방지)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", s2Id: "s2-p" }).returning();
    await db.insert(ingestJobs).values({ paperId: p.id, step: "references" });
    const fetchRefs = vi.fn(async () => []);
    expect(await backfillMissingReferences(db, fetchRefs)).toBe(0);
    expect(fetchRefs).not.toHaveBeenCalled();
  });

  it("개별 논문 실패는 건너뛰고 나머지를 계속한다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "Bad", s2Id: "s2-bad" });
    await db.insert(papers).values({ title: "Good", s2Id: "s2-good" });
    const fetchRefs = vi.fn(async (s2Id: string) => {
      if (s2Id === "s2-bad") throw new Error("S2 500");
      return [];
    });
    const n = await backfillMissingReferences(db, fetchRefs);
    expect(n).toBe(1); // good만 성공
  });
});
