import { describe, it, expect, vi } from "vitest";
import os from "node:os";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs, paperTasks, tasks, classifyInbox } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";
import type { CwcPaper } from "@/ingest/cwc";

// CWC 논문 픽스처 (태스크 1개 — paperTasks에 primary로 저장됨)
const CWC_PAPER: CwcPaper = {
  cwcId: "755",
  arxivId: "1706.03762",
  title: "Attention Is All You Need",
  abstract: "a",
  tldr: "t",
  published: "2017-06-12",
  thumbnailUrl: "/thumb.jpg",
  trendingScore: 2.5,
  bestRank: 3,
  bestMetric: "BLEU",
  benchmarkDataset: "WMT14",
  semanticScholarId: "s2x",
  urlPdf: null,
  repos: [],
  tasks: [{ cwcId: "6", name: "Machine Translation", slug: "machine-translation" }],
  methods: [],
  artifacts: [],
  organizations: [],
  leaderboardRanks: [],
  predecessors: [],
  successors: [],
};

function makeTestSteps(cwcPaperFn: (arxivId: string) => Promise<CwcPaper | null>) {
  return makeSteps({
    extractPdf: vi.fn(),
    resolve: vi.fn(),
    citations: vi.fn(),
    references: vi.fn(),
    embed: vi.fn(),
    fetchPdf: vi.fn(),
    fetchPdfUrl: vi.fn(),
    storageDir: os.tmpdir(),
    cwcPaper: vi.fn(cwcPaperFn),
  });
}

describe("metadata 스텝 → cwc 잡 인큐", () => {
  it("metadata 성공 시 embed·cwc 잡 모두 인큐한다", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ title: null, firstPage: "x", fullText: "y", arxivId: "1706.03762" })
      .returning();

    const steps = makeSteps({
      extractPdf: vi.fn(),
      citations: vi.fn(),
      references: vi.fn(),
      embed: vi.fn(),
      fetchPdf: vi.fn(),
      fetchPdfUrl: vi.fn(),
      storageDir: os.tmpdir(),
      cwcPaper: vi.fn(),
      resolve: vi.fn(async () => ({
        source: "arxiv_id" as const,
        meta: {
          s2Id: "s2-tr",
          title: "Attention Is All You Need",
          abstract: "a",
          venue: "NeurIPS",
          publicationDate: "2017-06-12",
          arxivId: "1706.03762",
          authors: [],
          citationCount: null,
          influentialCitationCount: null,
          referenceCount: null,
          fieldsOfStudy: [],
          tldr: null,
          doi: null,
          openAccessPdfUrl: null,
          publicationVenue: null,
        },
      })),
    });

    await steps.metadata(db, p.id);

    const jobs = await db.select().from(ingestJobs);
    const steps_queued = jobs.map((j) => j.step).sort();
    expect(steps_queued).toContain("embed");
    expect(steps_queued).toContain("cwc");
  });
});

describe("cwc 스텝 핸들러", () => {
  it("arxivId가 있으면 harvestCwcPaper를 호출하고 cwcFetchedAt을 기록한다", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ title: "T", arxivId: "1706.03762" })
      .returning();

    const cwcFn = vi.fn(async (_arxivId: string) => CWC_PAPER);
    const steps = makeTestSteps(cwcFn);

    await steps.cwc(db, p.id);

    // cwcPaper 목이 호출됐는지
    expect(cwcFn).toHaveBeenCalledWith("1706.03762");

    // cwcFetchedAt 기록 확인
    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(got.cwcFetchedAt).toBeInstanceOf(Date);
    expect(got.cwcId).toBe("755");

    // 후속 잡 없음(체인 말단)
    const jobs = await db.select().from(ingestJobs);
    expect(jobs).toHaveLength(0);
  });

  it("arxivId가 없으면 스킵 완료 — cwcPaper 호출 없음, 부작용 0", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ title: "Non-arXiv Paper" }) // arxivId null
      .returning();

    const cwcFn = vi.fn(async (_arxivId: string) => null);
    const steps = makeTestSteps(cwcFn);

    await steps.cwc(db, p.id);

    // cwcPaper 미호출
    expect(cwcFn).not.toHaveBeenCalled();

    // DB 부작용 없음
    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(got.cwcFetchedAt).toBeNull();
    const jobs = await db.select().from(ingestJobs);
    expect(jobs).toHaveLength(0);
  });

  it("CWC에 없는 논문(404=null) → cwcFetchedAt 기록, 태스크 0 → 인박스 행 생성", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ title: "Unknown Paper", arxivId: "9999.00001" })
      .returning();

    // CWC 404 시뮬레이션: harvestCwcPaper는 null을 받으면 완료로 기록(cwcFetchedAt 설정)
    const cwcFn = vi.fn(async (_arxivId: string) => null);
    const steps = makeTestSteps(cwcFn);

    await steps.cwc(db, p.id);

    // cwcFetchedAt 기록(404=완료 내장)
    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(got.cwcFetchedAt).toBeInstanceOf(Date);

    // paperTasks가 0이므로 인박스에 unclassified_paper 행 생성
    const inbox = await db
      .select()
      .from(classifyInbox)
      .where(eq(classifyInbox.kind, "unclassified_paper"));
    expect(inbox).toHaveLength(1);
    const payload = inbox[0].payload as { paperId: string };
    expect(payload.paperId).toBe(p.id);
  });

  it("CWC 태스크가 배정된 논문 → 인박스 행 미생성", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ title: "Classified Paper", arxivId: "1706.03762" })
      .returning();

    // CWC 수확으로 태스크 배정
    const cwcFn = vi.fn(async (_arxivId: string) => CWC_PAPER);
    const steps = makeTestSteps(cwcFn);

    await steps.cwc(db, p.id);

    // paperTasks에 행이 있음
    const ptRows = await db
      .select()
      .from(paperTasks)
      .where(eq(paperTasks.paperId, p.id));
    expect(ptRows.length).toBeGreaterThan(0);

    // 인박스 미생성
    const inbox = await db
      .select()
      .from(classifyInbox)
      .where(eq(classifyInbox.kind, "unclassified_paper"));
    expect(inbox).toHaveLength(0);
  });

  it("인박스 제안 멱등 — 동일 논문 cwc 재실행 시 중복 행 없음", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ title: "Unknown Paper", arxivId: "9999.00001" })
      .returning();

    const cwcFn = vi.fn(async (_arxivId: string) => null);
    const steps = makeTestSteps(cwcFn);

    await steps.cwc(db, p.id);
    await steps.cwc(db, p.id);

    const inbox = await db
      .select()
      .from(classifyInbox)
      .where(eq(classifyInbox.kind, "unclassified_paper"));
    expect(inbox).toHaveLength(1);
  });
});
