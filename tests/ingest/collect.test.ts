import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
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
    expect(paper.noPdfReason).toBeNull(); // 공개 PDF 주소가 있으면 받아 보기 전 — 아직 서지만이 아니다
  });

  it("(d) arXiv·공개 PDF 없음(S2 신원만) → 서지만 있는 논문(2026-11-25): no_open_pdf + 그 시각 · fetch_pdf 없이 metadata부터 · 응답 noPdf", async () => {
    const db = await createTestDb();
    const NOW = new Date(Date.UTC(2026, 10, 25, 1, 0));
    const result = await collectPaper(db, { title: "No PDF Paper", s2Id: "S2NOPDF" }, NOW);
    expect(result).toMatchObject({ result: "queued", noPdf: "no_open_pdf" });
    const [paper] = await db.select().from(papers);
    expect(paper).toMatchObject({
      id: result.paperId, kind: "external", status: "processing", s2Id: "S2NOPDF", arxivId: null, pdfPath: null,
      noPdfReason: "no_open_pdf", noPdfAt: NOW, entryVia: "gap_collect",
    });
    expect((await db.select().from(ingestJobs)).map((j) => j.step)).toEqual(["metadata"]);
  });

  it("(d2) 신원도 공개 PDF 주소도 없으면(제목만) not_collectable, 행 미생성", async () => {
    const db = await createTestDb();
    const result = await collectPaper(db, { title: "Title Only" });
    expect(result.result).toBe("not_collectable");
    expect(result.paperId).toBeUndefined();
    expect(await db.select().from(papers)).toHaveLength(0);
  });

  it("(f) DOI로도 중복을 본다 — 대소문자 무시(서재 DOI는 대소문자가 섞여 있다) · DOI만 있는 후보도 들인다(서지만 있는 논문)", async () => {
    const db = await createTestDb();
    const [existing] = await db.insert(papers).values({ title: "Existing", doi: "10.1145/ABC.123", status: "ready" }).returning();
    expect(await collectPaper(db, { doi: "10.1145/abc.123", s2Id: "S-OTHER" })).toEqual({ result: "exists", paperId: existing.id });
    const r = await collectPaper(db, { doi: " 10.1109/NEW.1 " });
    expect(r).toMatchObject({ result: "queued", noPdf: "no_open_pdf" });
    const [created] = await db.select().from(papers).where(eq(papers.id, r.paperId!));
    expect(created.doi).toBe("10.1109/NEW.1");
  });

  it("(e) entry를 넘기면 그 입장 경로로 만든다 — 추천 묶음 '+ 수집'(recommend/user, 2026-10-21)", async () => {
    const db = await createTestDb();
    const result = await collectPaper(db, { arxivId: "2501.00009", entry: { via: "recommend", by: "user" } });
    const [paper] = await db.select().from(papers);
    expect(result.paperId).toBe(paper.id);
    expect([paper.entryVia, paper.entryBy]).toEqual(["recommend", "user"]);
  });
});
