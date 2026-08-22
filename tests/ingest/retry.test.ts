import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs } from "@/db/schema";
import { retryPaper } from "@/ingest/retry";

describe("retryPaper", () => {
  it("failed 잡을 pending으로 되살리고 논문 상태를 복원한다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "failed" }).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "extract", status: "failed", attempts: 3, error: "x" });
    const ok = await retryPaper(db, paper.id);
    expect(ok).toBe(true);
    const [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("pending");
    expect(job.attempts).toBe(0);
    expect(job.error).toBeNull();
    const [p] = await db.select().from(papers);
    expect(p.status).toBe("processing"); // extract/metadata 재시도 → processing
  });

  it("fetch_pdf 재시도는 논문을 processing으로 되돌린다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ kind: "external", status: "failed" }).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "fetch_pdf", status: "failed", attempts: 3, error: "403" });
    await retryPaper(db, paper.id);
    const [p] = await db.select().from(papers);
    expect(p.status).toBe("processing"); // fetch_pdf는 본문 생성 스텝 → processing 복원
  });

  it("비필수 스텝(graph)만 실패한 ready 논문은 ready를 유지한다", async () => {
    // S-Task B2 갱신 근거: 종전 사례가 wiki였으나 스텝 제거로 현행 비필수 스텝 graph로 교체.
    // (옛 failed 'wiki' 원장 행을 retryPaper가 되살리는 경우는 queue.test.ts의 B2 방어 케이스가 핀.)
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "ready" }).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "graph", status: "failed", attempts: 3 });
    await retryPaper(db, paper.id);
    const [p] = await db.select().from(papers);
    expect(p.status).toBe("ready");
  });

  it("failed 잡이 없으면 false", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    expect(await retryPaper(db, paper.id)).toBe(false);
  });
});
