/**
 * TDD tests: ingest/requeue-review.ts (E-4 재개 경로)
 * requeueNeedsReview — needs_review 논문을 arxivId 수동 지정 후 metadata 잡 재인큐.
 * 핵심: 잡 재인큐·중복 인큐 방지·arxivId 저장·status 복원.
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs } from "@/db/schema";
import { eq } from "drizzle-orm";
import { requeueMetadata, requeueNeedsReview } from "@/ingest/requeue-review";

describe("requeueNeedsReview", () => {
  it("arxivId를 저장하고 metadata 잡을 새로 인큐(status processing 복원)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "needs_review", pdfPath: "/x.pdf", firstPage: "..." }).returning();

    const ok = await requeueNeedsReview(db, paper.id, "2401.00001");
    expect(ok).toBe(true);

    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.arxivId).toBe("2401.00001");
    expect(p.status).toBe("processing");

    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, paper.id));
    expect(jobs).toHaveLength(1);
    expect(jobs[0].step).toBe("metadata");
    expect(jobs[0].status).toBe("pending");
  });

  it("arxivId 없이도 재큐잉 가능(제목 재검색 재시도)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "needs_review", pdfPath: "/x.pdf" }).returning();
    const ok = await requeueNeedsReview(db, paper.id);
    expect(ok).toBe(true);
    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.arxivId).toBeNull(); // 지정 안 하면 그대로
    expect(p.status).toBe("processing");
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, paper.id));
    expect(jobs).toHaveLength(1);
  });

  it("이미 pending metadata 잡이 있으면 중복 인큐하지 않는다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "needs_review" }).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "metadata", status: "pending" });

    await requeueNeedsReview(db, paper.id, "2401.00002");

    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, paper.id));
    expect(jobs).toHaveLength(1); // 중복 없음
    // arxivId는 여전히 갱신된다
    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.arxivId).toBe("2401.00002");
  });

  it("running metadata 잡이 있어도 중복 인큐하지 않는다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "needs_review" }).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "metadata", status: "running" });

    await requeueNeedsReview(db, paper.id);

    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, paper.id));
    expect(jobs.filter((j) => j.step === "metadata")).toHaveLength(1);
  });

  it("failed metadata 잡은 되살려 재인큐(중복 신규 생성 없이 pending 복원)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "needs_review" }).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "metadata", status: "failed", attempts: 3, error: "no match" });

    await requeueNeedsReview(db, paper.id, "2401.00003");

    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, paper.id));
    expect(jobs).toHaveLength(1); // 신규 안 만들고 기존 failed를 되살림
    expect(jobs[0].status).toBe("pending");
    expect(jobs[0].attempts).toBe(0);
    expect(jobs[0].error).toBeNull();
  });

  it("존재하지 않는 paperId면 false", async () => {
    const db = await createTestDb();
    expect(await requeueNeedsReview(db, "00000000-0000-0000-0000-000000000000", "2401.0")).toBe(false);
  });
});

describe("requeueMetadata — override 모드(§4.B [다른 논문])", () => {
  it("ready 논문도 재큐잉한다 — arxivId 저장·status processing 복원·래치 설정", async () => {
    const db = await createTestDb();
    const [paper] = await db
      .insert(papers)
      .values({
        status: "ready", pdfPath: "/x.pdf", title: "엉뚱한 논문",
        arxivId: null, metaSource: "title_match", metaConfirmedAt: null,
      })
      .returning();
    // ready 논문은 metadata 잡이 done으로 남아 있다(체인 완주).
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "metadata", status: "done" });

    const ok = await requeueMetadata(db, paper.id, "2401.00001", { override: true });
    expect(ok).toBe(true);

    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.arxivId).toBe("2401.00001");
    expect(p.status).toBe("processing");
    expect(p.metaSource).toBe("manual");       // 래치 ①
    expect(p.metaConfirmedAt).toBeNull();      // 래치 ②

    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, paper.id));
    expect(jobs.filter((j) => j.step === "metadata" && j.status === "pending")).toHaveLength(1);
  });

  it("확인 끝난 논문을 override하면 확인 시각이 지워진다(다시 사람 손을 탄 메타)", async () => {
    const db = await createTestDb();
    const [paper] = await db
      .insert(papers)
      .values({ status: "ready", metaSource: "title_match", metaConfirmedAt: new Date() })
      .returning();
    await requeueMetadata(db, paper.id, "2401.00002", { override: true });
    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.metaConfirmedAt).toBeNull();
    expect(p.metaSource).toBe("manual");
  });

  it("override:false는 meta_source를 건드리지 않는다(needs_review 재개 경로 불변)", async () => {
    const db = await createTestDb();
    const [paper] = await db
      .insert(papers)
      .values({ status: "needs_review", metaSource: "title_match", metaConfirmedAt: null })
      .returning();
    await requeueMetadata(db, paper.id, "2401.00003", { override: false });
    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.metaSource).toBe("title_match");
  });

  it("requeueNeedsReview는 override:false 래퍼다(같은 잡 처리)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "needs_review" }).returning();
    expect(await requeueNeedsReview(db, paper.id, "2401.00004")).toBe(true);
    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.metaSource).toBeNull();
    expect(p.arxivId).toBe("2401.00004");
  });

  it("존재하지 않는 paperId면 false(override여도)", async () => {
    const db = await createTestDb();
    expect(
      await requeueMetadata(db, "00000000-0000-0000-0000-000000000000", "2401.0", { override: true }),
    ).toBe(false);
  });
});
