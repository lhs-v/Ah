import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs } from "@/db/schema";
import { CORPUS } from "@/corpus/entries";
import { seedCorpus } from "@/corpus/seed";

describe("seedCorpus", () => {
  it("코퍼스를 external 논문으로 만들고 fetch_pdf를 큐잉한다", async () => {
    const db = await createTestDb();
    await seedCorpus(db);
    const rows = await db.select().from(papers);
    expect(rows.length).toBe(CORPUS.length);
    expect(rows.every((p) => p.kind === "external")).toBe(true);
    expect(rows.every((p) => p.status === "processing")).toBe(true);
    expect(rows.every((p) => p.isMilestone === false)).toBe(true); // 지위는 플랜 B가 부여
    expect(rows.every((p) => p.entryVia === "seed" && p.entryBy === "job")).toBe(true); // 입장 경로(0068)
    const first = rows.find((p) => p.arxivId === CORPUS[0].arxivId)!;
    expect(first.fields).toEqual(CORPUS[0].fields);
    expect(first.corpusAxis).toBe(CORPUS[0].axis);
    expect(first.corpusReason).toBe(CORPUS[0].reason);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "fetch_pdf"));
    expect(jobs.length).toBe(CORPUS.length);
  });

  it("두 번 실행해도 논문·잡이 중복되지 않는다 (idempotent)", async () => {
    const db = await createTestDb();
    await seedCorpus(db);
    await seedCorpus(db);
    const rows = await db.select().from(papers);
    expect(rows.length).toBe(CORPUS.length);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "fetch_pdf"));
    expect(jobs.length).toBe(CORPUS.length);
  });

  it("이미 존재하는 논문(재수록 구 이정표)에는 코퍼스 메타만 백필하고 새 행을 만들지 않는다", async () => {
    const db = await createTestDb();
    const c = CORPUS[0];
    const [existing] = await db
      .insert(papers)
      .values({ kind: "external", status: "ready", title: c.title, arxivId: c.arxivId, pdfPath: "/tmp/x.pdf" })
      .returning();
    await seedCorpus(db);
    const same = await db.select().from(papers).where(eq(papers.arxivId, c.arxivId));
    expect(same).toHaveLength(1);
    expect(same[0].id).toBe(existing.id);
    expect(same[0].fields).toEqual(c.fields); // 백필됨
    expect(same[0].corpusAxis).toBe(c.axis);
    expect(same[0].status).toBe("ready"); // 기존 상태는 건드리지 않음
    expect(same[0].entryVia).toBeNull(); // 입장 경로도 덮지 않는다 — 기존 행은 0068 백필의 몫
  });

  it("pdfPath가 이미 있으면 fetch_pdf를 큐잉하지 않는다", async () => {
    const db = await createTestDb();
    const c = CORPUS[0];
    await db
      .insert(papers)
      .values({ kind: "external", status: "ready", title: c.title, arxivId: c.arxivId, pdfPath: "/tmp/x.pdf" });
    await seedCorpus(db);
    const jobs = await db.select().from(ingestJobs);
    const forExisting = jobs.filter((j) => j.step === "fetch_pdf");
    expect(forExisting.length).toBe(CORPUS.length - 1); // 기존 1편 제외 전원
  });

  it("pending fetch_pdf가 있으면 다시 큐잉하지 않는다", async () => {
    const db = await createTestDb();
    await seedCorpus(db); // 전원 fetch_pdf pending 상태
    await seedCorpus(db); // 재실행
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "fetch_pdf"));
    expect(jobs.length).toBe(CORPUS.length);
  });
});
