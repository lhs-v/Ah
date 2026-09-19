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

describe("retryRouteLogic — override(§4.B [다른 논문])", () => {
  it("ready 논문 + override + arxivId → status 무관하게 override 재큐잉", async () => {
    const db = await createTestDb();
    const [paper] = await db
      .insert(papers)
      .values({ status: "ready", pdfPath: "/x.pdf", metaSource: "title_match", metaConfirmedAt: null })
      .returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "metadata", status: "done" });

    const result = await retryRouteLogic(db, paper.id, "2401.00001", { override: true });

    expect(result.ok).toBe(true);
    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.arxivId).toBe("2401.00001");
    expect(p.status).toBe("processing");
    expect(p.metaSource).toBe("manual");
    expect(p.metaConfirmedAt).toBeNull();
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, paper.id));
    expect(jobs.filter((j) => j.step === "metadata" && j.status === "pending")).toHaveLength(1);
  });

  it("needs_review 논문 + override + arxivId → 같은 override 경로(래치 설정)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "needs_review", pdfPath: "/x.pdf" }).returning();

    const result = await retryRouteLogic(db, paper.id, "2401.00002", { override: true });

    expect(result.ok).toBe(true);
    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.metaSource).toBe("manual");
  });

  it("override인데 arxivId가 없으면 400(무엇으로 재해소할지 모른다)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "ready" }).returning();

    const result = await retryRouteLogic(db, paper.id, undefined, { override: true });

    expect(result.ok).toBe(false);
    expect((result as { ok: false; status: number }).status).toBe(400);
  });

  it("override 없이 ready 논문이면 기존 경로 그대로(재큐잉 없음)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "ready" }).returning();

    const result = await retryRouteLogic(db, paper.id, "2401.00003");

    expect(result.ok).toBe(false); // 실패 잡 없음 → retryPaper 404
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, paper.id));
    expect(jobs).toHaveLength(0);
  });

  it("override + 없는 논문 → 404", async () => {
    const db = await createTestDb();
    const result = await retryRouteLogic(db, "00000000-0000-0000-0000-000000000000", "2401.0", { override: true });
    expect(result.ok).toBe(false);
    expect((result as { ok: false; status: number }).status).toBe(404);
  });
});
