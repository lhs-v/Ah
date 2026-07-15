/**
 * TDD: Fix 3 — retry 라우팅 조건
 * arxivId 재해소 경로를 status==="needs_review"로 한정.
 * failed 논문은 arxivId 바디가 있어도 retryPaper(PDF 업로드 경로) 안내를 받는다.
 *
 * 라우트 POST /api/papers/[id]/retry 로직을 분리한 retryRouteLogic(db, id, arxivId)으로 테스트.
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs } from "@/db/schema";
import { eq } from "drizzle-orm";
import { retryRouteLogic } from "@/app/api/papers/[id]/retry/logic";

describe("retryRouteLogic — status별 라우팅", () => {
  it("needs_review 논문 → arxivId 없이도 재큐잉(requeueNeedsReview 경로)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "needs_review", pdfPath: "/x.pdf" }).returning();

    const result = await retryRouteLogic(db, paper.id, undefined);

    expect(result.ok).toBe(true);
    // metadata 잡이 생성돼야 한다
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, paper.id));
    expect(jobs.some((j) => j.step === "metadata" && j.status === "pending")).toBe(true);
  });

  it("needs_review 논문 + arxivId → arxivId 저장 후 재큐잉", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "needs_review", pdfPath: "/x.pdf" }).returning();

    const result = await retryRouteLogic(db, paper.id, "2401.00001");

    expect(result.ok).toBe(true);
    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.arxivId).toBe("2401.00001");
  });

  it("failed 논문 + arxivId 바디 → retryPaper 경로(재큐잉 안 함) + 안내 메시지", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "failed" }).returning();
    await db
      .insert(ingestJobs)
      .values({ paperId: paper.id, step: "extract", status: "failed", attempts: 3, error: "err" });

    // arxivId가 바디에 있어도 failed는 retryPaper 경로여야 한다
    const result = await retryRouteLogic(db, paper.id, "2401.99999");

    expect(result.ok).toBe(true);
    // metadata 잡이 생성되면 안 된다 (requeueNeedsReview 미실행)
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, paper.id));
    expect(jobs.some((j) => j.step === "metadata")).toBe(false);
    // extract 잡이 pending으로 복원돼야 한다 (retryPaper 실행됨)
    expect(jobs.some((j) => j.step === "extract" && j.status === "pending")).toBe(true);
  });

  it("failed 논문 + 실패 잡 없음 → {ok:false, status:404}", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "failed" }).returning();

    const result = await retryRouteLogic(db, paper.id, undefined);

    expect(result.ok).toBe(false);
    expect((result as { ok: false; status: number }).status).toBe(404);
  });

  it("존재하지 않는 paperId → {ok:false, status:404}", async () => {
    const db = await createTestDb();
    const result = await retryRouteLogic(db, "00000000-0000-0000-0000-000000000000", undefined);
    expect(result.ok).toBe(false);
    expect((result as { ok: false; status: number }).status).toBe(404);
  });
});
