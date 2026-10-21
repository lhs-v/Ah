import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs } from "@/db/schema";
import { collectPaper } from "@/ingest/collect";

describe("collectPaper — 인용 따라 수집 (§3.2)", () => {
  it("(a) arXiv 후보 → papers 행(external·processing·arxivId) + fetch_pdf 잡, queued+paperId 반환", async () => {
    const db = await createTestDb();
    const result = await collectPaper(db, {
      arxivId: "2312.00001",
      title: "Test Paper Title",
      s2Id: "S2ABC",
    });
    expect(result.result).toBe("queued");
    expect(result.paperId).toBeTruthy();

    const [paper] = await db.select().from(papers);
    expect(paper.kind).toBe("external");
    expect(paper.status).toBe("processing");
    expect(paper.arxivId).toBe("2312.00001");
    expect(paper.title).toBe("Test Paper Title");
    expect(paper.s2Id).toBe("S2ABC");
    expect(paper.entryVia).toBe("gap_collect"); // 입장 경로(0068)
    expect(paper.entryBy).toBe("user");

    const [job] = await db.select().from(ingestJobs);
    expect(job.step).toBe("fetch_pdf");
    expect(job.status).toBe("pending");
    expect(job.paperId).toBe(paper.id);
    expect(result.paperId).toBe(paper.id);
  });

  it("(b) 이미 코퍼스(s2Id 일치) → exists+기존 id, 행 미생성", async () => {
    const db = await createTestDb();
    const [existing] = await db
      .insert(papers)
      .values({ title: "Existing", s2Id: "S2EXIST", status: "ready" })
      .returning();

    const result = await collectPaper(db, {
      s2Id: "S2EXIST",
      title: "Duplicate Candidate",
    });
    expect(result.result).toBe("exists");
    expect(result.paperId).toBe(existing.id);

    const allPapers = await db.select().from(papers);
    expect(allPapers).toHaveLength(1);
  });

  it("(c) openAccessPdfUrl만 있는 후보 → openAccessPdfUrl 저장 + queued", async () => {
    const db = await createTestDb();
    const result = await collectPaper(db, {
      openAccessPdfUrl: "https://example.com/paper.pdf",
      title: "OA Only Paper",
      s2Id: "S2OA",
    });
    expect(result.result).toBe("queued");
    expect(result.paperId).toBeTruthy();

    const [paper] = await db.select().from(papers);
    expect(paper.openAccessPdfUrl).toBe("https://example.com/paper.pdf");
    expect(paper.kind).toBe("external");
    expect(paper.status).toBe("processing");

    const [job] = await db.select().from(ingestJobs);
    expect(job.step).toBe("fetch_pdf");
    expect(job.paperId).toBe(paper.id);
  });

  it("(d) 식별자 없음 → not_collectable, 행 미생성", async () => {
    const db = await createTestDb();
    const result = await collectPaper(db, {
      title: "No Identifiers",
      s2Id: "S2NOID",
    });
    expect(result.result).toBe("not_collectable");
    expect(result.paperId).toBeUndefined();

    const allPapers = await db.select().from(papers);
    expect(allPapers).toHaveLength(0);
  });

  it("(e) entry를 넘기면 그 입장 경로로 만든다 — 추천 묶음 '+ 수집'(recommend/user, 2026-10-21)", async () => {
    const db = await createTestDb();
    const result = await collectPaper(db, { arxivId: "2501.00009", entry: { via: "recommend", by: "user" } });
    const [paper] = await db.select().from(papers);
    expect(result.paperId).toBe(paper.id);
    expect([paper.entryVia, paper.entryBy]).toEqual(["recommend", "user"]);
  });
});
