import { describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, paperReferences, citations, ingestJobs, edges } from "@/db/schema";
import { backfillMissingReferences } from "@/ingest/backfill-references";

describe("backfillMissingReferences (일회성·idempotent — 잡 큐 밖: 위키 재생성 방지)", () => {
  // (S-Task B4: 종전 케이스명 "…엣지를 재계산한다"는 07-18 제거된 동작을 서술하던 표류 — 수집 전용으로 정정.)
  it("s2Id 있고 references 없는 논문만 수집한다 (엣지 무접촉·잡 큐 무접촉)", async () => {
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
    // 07-18 단일 원천화로 백필의 엣지 재계산 자체가 제거됐다 — 엣지 무접촉을 0행으로 핀.
    expect(await db.select().from(edges)).toHaveLength(0);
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

  it("references 단계를 마친(done) 논문은 다시 묻지 않는다 · 실패한 단계의 논문은 대상으로 남는다(2026-11-25 S2 429)", async () => {
    const db = await createTestDb();
    const [done] = await db.insert(papers).values({ title: "단계 마침(S2 0건)", s2Id: "s2-done" }).returning();
    const [failed] = await db.insert(papers).values({ title: "단계 실패", s2Id: "s2-failed" }).returning();
    await db.insert(ingestJobs).values([
      { paperId: done.id, step: "references", status: "done" },
      { paperId: failed.id, step: "references", status: "failed" },
    ]);
    const fetchRefs = vi.fn(async (_s2Id: string) => []);
    expect(await backfillMissingReferences(db, fetchRefs)).toBe(1);
    expect(fetchRefs.mock.calls.map((c) => c[0])).toEqual(["s2-failed"]);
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
    expect(n).toBe(1); // good만 성공(참고문헌 0건이라도 예외 없이 처리됐으면 성공 집계)
  });

  it("S2가 0건 반환하고 fullText에 서지가 있으면 PDF 파싱으로 폴백해 source='pdf'로 채운다", async () => {
    const db = await createTestDb();
    const fullText =
      "Title\nReferences\n" +
      "[1] A. One. First Cited Paper. arXiv preprint arXiv:2312.00752, 2023.\n" +
      "[2] B. Two. Second Cited Paper. NeurIPS, 2020.\n" +
      "[3] C. Three. Third Cited Paper. arXiv preprint arXiv:1706.03762, 2017.\n";
    const [p] = await db.insert(papers).values({ title: "S2Empty", s2Id: "s2-empty", fullText }).returning();
    const fetchRefs = vi.fn(async () => []); // referenceCount=0
    const n = await backfillMissingReferences(db, fetchRefs);
    expect(n).toBe(1);
    const rows = await db.select().from(paperReferences).where(eq(paperReferences.paperId, p.id));
    expect(rows.length).toBe(3);
    expect(rows.every((r) => r.source === "pdf")).toBe(true);
    expect(rows.some((r) => r.citedArxivId === "2312.00752")).toBe(true);
  });

  it("S2가 0건 반환하고 fullText도 없으면 아무 것도 쓰지 않지만 성공으로 집계한다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "Empty", s2Id: "s2-empty2" }).returning();
    const fetchRefs = vi.fn(async () => []);
    const n = await backfillMissingReferences(db, fetchRefs);
    expect(n).toBe(1);
    expect(await db.select().from(paperReferences).where(eq(paperReferences.paperId, p.id))).toHaveLength(0);
  });
});
