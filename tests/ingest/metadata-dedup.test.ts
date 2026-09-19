import { describe, it, expect, vi } from "vitest";
import os from "node:os";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs, highlights } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";
import type { PaperMeta } from "@/ingest/semantic-scholar";
import { arxivMonthDate } from "@/ingest/arxiv-date";

const META: PaperMeta = {
  s2Id: "s2-tr", title: "Attention Is All You Need", abstract: "a", venue: "NeurIPS",
  publicationDate: "2017-06-12", arxivId: "1706.03762", authors: [],
  citationCount: null, influentialCitationCount: null, referenceCount: null,
  fieldsOfStudy: [], tldr: null, doi: null, openAccessPdfUrl: null, publicationVenue: null,
};

const META_NO_ARXIV: PaperMeta = {
  s2Id: "S1", title: "S2-only Paper", abstract: null, venue: null,
  publicationDate: null, arxivId: null, authors: [],
  citationCount: null, influentialCitationCount: null, referenceCount: null,
  fieldsOfStudy: [], tldr: null, doi: null, openAccessPdfUrl: null, publicationVenue: null,
};

const META_WITH_METRICS: PaperMeta = {
  s2Id: "s2-metrics", title: "Metrics Paper", abstract: "abs", venue: "ICML",
  publicationDate: "2020-01-01", arxivId: null, authors: [],
  citationCount: 120000, influentialCitationCount: 9000, referenceCount: 40,
  fieldsOfStudy: ["Computer Science"], tldr: "한줄 요약",
  doi: "10.1/test", openAccessPdfUrl: "https://x/pdf", publicationVenue: null,
};

function stepsResolving(meta: PaperMeta | null) {
  return makeSteps({
    extractPdf: vi.fn(), citations: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), references: vi.fn(),
    // 여정 T2: deps.resolve는 { meta, source }를 돌려준다(경로 기록). 이 파일의 관심사는 병합·계량이라
    // source는 고정값으로 둔다 — 경로별 기록 핀은 tests/ingest/metadata-step-source.test.ts.
    resolve: vi.fn(async () => (meta ? { meta, source: "arxiv_id" as const } : null)),
    storageDir: os.tmpdir(),
  });
}

describe("metadata 병합 승격 (TODO(dup) 해소 — 그래프 2.0 선행)", () => {
  it("해석된 arxivId가 기존 논문 것이면 새 행을 기존으로 병합하고 파이프라인을 끝낸다", async () => {
    const db = await createTestDb();
    const [existing] = await db
      .insert(papers)
      .values({ title: "Transformer(코퍼스)", arxivId: "1706.03762", status: "ready", corpusAxis: "impact", fullText: "기존 본문" })
      .returning();
    const [uploaded] = await db.insert(papers).values({ title: null, firstPage: "x", fullText: "업로드 본문" }).returning();
    await db.insert(highlights).values({ paperId: uploaded.id, page: 1, position: {}, selectedText: "주석" });

    const steps = stepsResolving(META);
    await steps.metadata(db, uploaded.id);

    expect(await db.select().from(papers).where(eq(papers.id, uploaded.id))).toHaveLength(0); // 새 행 흡수됨
    const [hl] = await db.select().from(highlights);
    expect(hl.paperId).toBe(existing.id); // 주석은 기존 논문으로
    expect(await db.select().from(ingestJobs)).toHaveLength(0); // embed 등 후속 잡 미생성
    const [kept] = await db.select().from(papers).where(eq(papers.id, existing.id));
    expect(kept.status).toBe("ready"); // 기존 논문 무손상
  });

  it("중복이 아니면 기존 동작 그대로 (ready + embed 큐잉)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x" }).returning();
    const steps = stepsResolving(META);
    await steps.metadata(db, p.id);
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.status).toBe("ready");
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "embed"));
    expect(jobs).toHaveLength(1);
  });

  it("비-arXiv 논문도 s2Id 일치로 병합된다 (§2.6)", async () => {
    const db = await createTestDb();
    // 기존 논문: arxivId null, s2Id="S1" (S2-only)
    const [existing] = await db
      .insert(papers)
      .values({ title: "S2-only(코퍼스)", arxivId: null, s2Id: "S1", status: "ready" })
      .returning();
    // 새 업로드 논문 (firstPage만 있는 신규 행)
    const [uploaded] = await db
      .insert(papers)
      .values({ title: null, firstPage: "x" })
      .returning();

    // resolve 목이 s2Id="S1", arxivId=null 반환 → s2Id 일치로 기존에 병합되어야 함
    const steps = stepsResolving(META_NO_ARXIV);
    await steps.metadata(db, uploaded.id);

    // 새 행은 소멸해야 한다 (mergePaperPair 경로)
    expect(await db.select().from(papers).where(eq(papers.id, uploaded.id))).toHaveLength(0);
    // 기존 행은 잔존해야 한다
    const [kept] = await db.select().from(papers).where(eq(papers.id, existing.id));
    expect(kept).toBeDefined();
    expect(kept.status).toBe("ready");
  });

  it("metadata가 계량 필드를 저장한다 (§2.1)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x" }).returning();

    const steps = stepsResolving(META_WITH_METRICS);
    await steps.metadata(db, p.id);

    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.citationCount).toBe(120000);
    expect(after.influentialCitationCount).toBe(9000);
    expect(after.referenceCount).toBe(40);
    expect(after.fieldsOfStudy).toEqual(["Computer Science"]);
    expect(after.tldr).toBe("한줄 요약");
    expect(after.doi).toBe("10.1/test");
    expect(after.openAccessPdfUrl).toBe("https://x/pdf");
    expect(after.s2FetchedAt).not.toBeNull();
  });
});

describe("metadata step — arXiv YYMM publicationDate 폴백", () => {
  it("S2가 publicationDate null이고 arxivId가 신형이면 arXiv YYMM으로 채운다", async () => {
    const db = await createTestDb();
    // Swin Transformer: arxivId=2103.14030, S2는 publicationDate null 줄 수 있음
    const [p] = await db.insert(papers).values({ firstPage: "swin first page", arxivId: "2103.14030" }).returning();

    const metaNullDate: PaperMeta = {
      ...META, s2Id: "s2-swin", title: "Swin Transformer",
      arxivId: "2103.14030", publicationDate: null,
    };
    const steps = stepsResolving(metaNullDate);
    await steps.metadata(db, p.id);

    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    // 2103 → 2021-03-01
    expect(after.publicationDate).toBe("2021-03-01");
  });

  it("S2가 publicationDate null이고 arxivId도 없으면 null 유지", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x" }).returning();

    const metaNullDate: PaperMeta = {
      ...META_NO_ARXIV, s2Id: "s2-none2", publicationDate: null, arxivId: null,
    };
    const steps = stepsResolving(metaNullDate);
    await steps.metadata(db, p.id);

    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.publicationDate).toBeNull();
  });
});
