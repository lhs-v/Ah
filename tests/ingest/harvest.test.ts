import { describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import {
  papers, authors, paperAuthors, paperReferences, paperReception,
} from "@/db/schema";
import { harvestPaper, harvestBatch, type HarvestDeps } from "@/ingest/harvest";
import type {
  PaperMeta, ReferenceItem, ReceptionItem,
} from "@/ingest/semantic-scholar";

// 확장 PaperMeta 목 — citationCount 등 계량 + authorId 보유 저자 2인.
const META: PaperMeta = {
  s2Id: "s2-seed",
  title: "Attention Is All You Need",
  abstract: "요약본",
  venue: "NeurIPS",
  publicationDate: "2017-06-12",
  arxivId: "1706.03762",
  citationCount: 120000,
  influentialCitationCount: 9000,
  referenceCount: 40,
  fieldsOfStudy: ["Computer Science"],
  tldr: "트랜스포머 한줄",
  doi: "10.1/x",
  openAccessPdfUrl: "https://x/pdf",
  authors: [
    { name: "Ashish Vaswani", affiliation: "Google", authorId: "1741101" },
    { name: "Noam Shazeer", affiliation: "Google", authorId: "2827616" },
  ],
};

const REFS: ReferenceItem[] = [
  {
    citedS2Id: "s2-layernorm", citedArxivId: "1607.06450",
    intent: "methodology", intents: ["methodology"], isInfluential: true,
    citedTitle: "Layer Normalization", citedYear: 2016,
    citedAuthors: ["J. Ba", "J. Kiros", "G. Hinton"], citedCitationCount: 30000,
    citedOpenAccessPdfUrl: "https://oa/layernorm", citedDoi: "10.2/y",
  },
  {
    citedS2Id: "s2-adam", citedArxivId: "1412.6980",
    intent: null, intents: [], isInfluential: false,
    citedTitle: "Adam", citedYear: 2014,
    citedAuthors: ["D. Kingma", "J. Ba"], citedCitationCount: 100000,
    citedOpenAccessPdfUrl: null, citedDoi: null,
  },
];

const RECEPTION: ReceptionItem[] = [
  {
    source: "s2_context", text: "We build on the Transformer.",
    intent: "background", isInfluential: true,
    citingTitle: "BERT", citingS2Id: "s2-bert", citingArxivId: "1810.04805",
    url: "https://arxiv.org/abs/1810.04805",
  },
];

const YEARS: Record<string, number> = { "2019": 3 };

function mockDeps(over: Partial<HarvestDeps> = {}): HarvestDeps {
  return {
    paper: vi.fn(async () => META),
    references: vi.fn(async () => REFS),
    reception: vi.fn(async () => RECEPTION),
    years: vi.fn(async () => YEARS),
    paceMs: 0,
    ...over,
  };
}

describe("harvestPaper — 씨앗 논문 전량 재수확 (§2.5)", () => {
  it("계량·저자·refs·reception·citationYears를 갱신한다", async () => {
    const db = await createTestDb();
    // 씨앗 논문: s2Id 보유 + 기존 저자·refs·reception 행이 이미 존재(전량 교체 증명용).
    const [p] = await db.insert(papers).values({
      title: "옛 제목", s2Id: "s2-seed", venue: "옛 학회",
    }).returning();
    const [legacyAuthor] = await db.insert(authors).values({ name: "Ashish Vaswani" }).returning();
    await db.insert(paperAuthors).values({ paperId: p.id, authorId: legacyAuthor.id, position: 0 });
    await db.insert(paperReferences).values({ paperId: p.id, citedS2Id: "stale-ref" });
    await db.insert(paperReception).values({
      paperId: p.id, source: "s2_context", text: "옛 수용", isInfluential: false,
    });

    await harvestPaper(db, mockDeps(), p.id);

    // 논문 계량·citationYears·s2FetchedAt
    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(got.citationCount).toBe(120000);
    expect(got.influentialCitationCount).toBe(9000);
    expect(got.referenceCount).toBe(40);
    expect(got.tldr).toBe("트랜스포머 한줄");
    expect(got.citationYears).toEqual({ "2019": 3 });
    expect(got.s2FetchedAt).toBeInstanceOf(Date);
    expect(got.venue).toBe("NeurIPS"); // meta.venue 채택

    // 저자: 레거시 행 승격(s2AuthorId 부여) + 두 번째 저자 신규
    const [va] = await db.select().from(authors).where(eq(authors.id, legacyAuthor.id));
    expect(va.s2AuthorId).toBe("1741101");
    const allAuthors = await db.select().from(authors);
    expect(allAuthors).toHaveLength(2);
    const links = await db.select().from(paperAuthors).where(eq(paperAuthors.paperId, p.id));
    expect(links).toHaveLength(2);

    // refs: 목으로 전량 교체
    const refs = await db.select().from(paperReferences).where(eq(paperReferences.paperId, p.id));
    expect(refs).toHaveLength(2);
    expect(refs.map((r) => r.citedTitle).sort()).toEqual(["Adam", "Layer Normalization"]);
    expect(refs.find((r) => r.citedS2Id === "stale-ref")).toBeUndefined();

    // reception: 교체 + isInfluential true
    const rec = await db.select().from(paperReception).where(eq(paperReception.paperId, p.id));
    expect(rec).toHaveLength(1);
    expect(rec[0].isInfluential).toBe(true);
    expect(rec[0].citingTitle).toBe("BERT");
  });
});

describe("harvestPaper — s2FetchedAt 완주 후 기록 (Critical)", () => {
  it("years 실패 시 s2FetchedAt 미기록 — 부분 실패는 재수확 대상으로 남는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "테스트", s2Id: "s2-seed" }).returning();
    // years만 reject — 4연쇄 중 마지막 단계에서 실패
    const deps = mockDeps({ years: vi.fn(async () => { throw new Error("S2 500"); }) });
    await expect(harvestPaper(db, deps, p.id)).rejects.toThrow("S2 500");
    // s2FetchedAt은 여전히 null — 부분 실패가 완료로 위장되지 않는다
    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(got.s2FetchedAt).toBeNull();
    // harvestBatch 경유 시 failed 집계 확인
    const [p2] = await db.insert(papers).values({ title: "배치 테스트", s2Id: "s2-batch" }).returning();
    const batchDeps = mockDeps({ years: vi.fn(async () => { throw new Error("S2 500"); }) });
    const report = await harvestBatch(db, batchDeps, 10);
    expect(report.failed.length).toBeGreaterThan(0);
    expect(report.remaining).toBeGreaterThan(0);
  });
});

describe("harvestBatch — 순서·잔여 (§2.5)", () => {
  it("s2Id 없는 논문은 스킵 집계", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "s2 없음" }); // s2Id null
    const report = await harvestBatch(db, mockDeps(), 10);
    expect(report.skipped).toBe(1);
    expect(report.done).toBe(0);
  });

  it("s2FetchedAt 오래된(null 우선) 순 limit개 처리하고 남은 수를 보고한다", async () => {
    const db = await createTestDb();
    // 논문 3편: null 2편(수확 대상 우선) + 과거 1편.
    await db.insert(papers).values({ title: "null-A", s2Id: "s2-a" });
    await db.insert(papers).values({ title: "null-B", s2Id: "s2-b" });
    await db.insert(papers).values({
      title: "old-C", s2Id: "s2-c", s2FetchedAt: new Date("2020-01-01"),
    });

    // 각 논문의 s2Id에 맞춰 paper 목이 다른 title을 돌려주게 해 어떤 논문이 처리됐는지 추적.
    const paperFn = vi.fn(async (s2Id: string) => ({ ...META, s2Id, title: `meta-${s2Id}` }));
    const report = await harvestBatch(db, mockDeps({ paper: paperFn }), 2);

    expect(report.done).toBe(2);
    expect(report.skipped).toBe(0);
    // null 우선 순서 검증: s2-a·s2-b가 처리되고 과거 s2-c는 남는다.
    const processed = paperFn.mock.calls.map((c) => c[0]).sort();
    expect(processed).toEqual(["s2-a", "s2-b"]);
    // remaining = s2FetchedAt IS NULL 기준 — 2편 처리 후 0(둘 다 갱신됨).
    expect(report.remaining).toBe(0);
  });
});
