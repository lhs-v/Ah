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
import { arxivMonthDate } from "@/ingest/arxiv-date";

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
  publicationVenue: null,
  authors: [
    { name: "Ashish Vaswani", affiliation: "Google", authorId: "1741101" },
    { name: "Noam Shazeer", affiliation: "Google", authorId: "2827616" },
  ],
};

const REFS: ReferenceItem[] = [
  {
    citedS2Id: "s2-layernorm", citedArxivId: "1607.06450",
    intents: ["methodology"], isInfluential: true,
    citedTitle: "Layer Normalization", citedYear: 2016,
    citedAuthors: ["J. Ba", "J. Kiros", "G. Hinton"], citedCitationCount: 30000,
    citedOpenAccessPdfUrl: "https://oa/layernorm", citedDoi: "10.2/y",
  },
  {
    citedS2Id: "s2-adam", citedArxivId: "1412.6980",
    intents: [], isInfluential: false,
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

function mockDeps(over: Partial<HarvestDeps> = {}): HarvestDeps {
  return {
    paper: vi.fn(async () => META),
    references: vi.fn(async () => REFS),
    reception: vi.fn(async () => RECEPTION),
    paceMs: 0,
    ...over,
  };
}

describe("harvestPaper — 씨앗 논문 전량 재수확 (§2.5)", () => {
  it("계량·저자·refs·reception을 갱신한다", async () => {
    const db = await createTestDb();
    // 씨앗 논문: s2Id 보유 + 기존 저자·refs·reception 행이 이미 존재(전량 교체 증명용).
    const [p] = await db.insert(papers).values({
      title: "옛 제목", s2Id: "s2-seed", venue: "옛 학회",
    }).returning();
    const [legacyAuthor] = await db.insert(authors).values({ name: "Ashish Vaswani", slug: "ashish-vaswani" }).returning();
    await db.insert(paperAuthors).values({ paperId: p.id, authorId: legacyAuthor.id, position: 0 });
    await db.insert(paperReferences).values({ paperId: p.id, citedS2Id: "stale-ref" });
    await db.insert(paperReception).values({
      paperId: p.id, source: "s2_context", text: "옛 수용", isInfluential: false,
    });

    await harvestPaper(db, mockDeps(), p.id);

    // 논문 계량·s2FetchedAt
    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(got.citationCount).toBe(120000);
    expect(got.influentialCitationCount).toBe(9000);
    expect(got.referenceCount).toBe(40);
    expect(got.tldr).toBe("트랜스포머 한줄");
    // (구 citationYears 검증은 컬럼 철거(07-17)와 함께 제거 — 연도 수집은 07-14부터 안 한다)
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
  it("reception 실패 시 s2FetchedAt 미기록 — 부분 실패는 재수확 대상으로 남는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "테스트", s2Id: "s2-seed" }).returning();
    // reception만 reject — 3연쇄 중 마지막 단계에서 실패
    const deps = mockDeps({ reception: vi.fn(async () => { throw new Error("S2 500"); }) });
    await expect(harvestPaper(db, deps, p.id)).rejects.toThrow("S2 500");
    // s2FetchedAt은 여전히 null — 부분 실패가 완료로 위장되지 않는다
    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(got.s2FetchedAt).toBeNull();
    // harvestBatch 경유 시 failed 집계 확인
    await db.insert(papers).values({ title: "배치 테스트", s2Id: "s2-batch" });
    const batchDeps = mockDeps({ reception: vi.fn(async () => { throw new Error("S2 500"); }) });
    const report = await harvestBatch(db, batchDeps, 10);
    expect(report.failed.length).toBeGreaterThan(0);
    expect(report.remaining).toBeGreaterThan(0);
  });
});

describe("harvestBatch — 순서·잔여 (§2.5)", () => {
  it("s2Id 없는 논문은 대상 선정·remaining 모두에서 제외된다", async () => {
    // S-Task B3 의식적 갱신: 종전 핀은 "선정 후 스킵 집계"(skipped=1)였으나, 그 스킵이
    // limit을 소모하고 remaining(s2FetchedAt IS NULL 전체)에 영구 잔류하는 예산 누수의
    // 원천이었다 — 이제 where(s2Id IS NOT NULL)로 애초에 뽑지 않는다.
    const db = await createTestDb();
    await db.insert(papers).values({ title: "s2 없음" }); // s2Id null
    const report = await harvestBatch(db, mockDeps(), 10);
    expect(report.skipped).toBe(0);
    expect(report.done).toBe(0);
    expect(report.remaining).toBe(0); // 식별자 없는 논문은 잔여로도 안 세인다
  });

  it("s2Id 없는 논문이 nulls-first 머리에서 limit을 소모하지 않고 remaining이 0으로 수렴한다 (S-Task B3 예산 누수 핀)", async () => {
    const db = await createTestDb();
    // 식별자 없는 논문은 s2FetchedAt null이라 정렬 머리에 선다 — 종전엔 limit 1을 스킵으로 소모해
    // 실수확 0건 + remaining 1(영구)이 됐다.
    await db.insert(papers).values({ title: "no-id" }); // s2Id null · s2FetchedAt null
    await db.insert(papers).values({ title: "old", s2Id: "s2-old", s2FetchedAt: new Date("2020-01-01") });
    const report = await harvestBatch(db, mockDeps(), 1);
    expect(report.done).toBe(1); // 예산이 실수확에 쓰인다
    expect(report.skipped).toBe(0);
    expect(report.remaining).toBe(0); // route.ts "remaining 0까지 반복 호출" 운영 지침이 참이 된다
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

describe("harvestPaper — arXiv YYMM 폴백 (pubdate null 복구)", () => {
  it("S2가 publicationDate null을 줄 때 arXiv ID에서 연월 유도해 기존 null을 채운다", async () => {
    const db = await createTestDb();
    // BERT: arxivId=1810.04805, S2가 publicationDate null(연도만 아는 케이스)
    const [p] = await db.insert(papers).values({
      title: "BERT", s2Id: "s2-bert", arxivId: "1810.04805",
      publicationDate: null, // 이미 null인 상태
    }).returning();

    const metaNullDate: PaperMeta = { ...META, s2Id: "s2-bert", arxivId: "1810.04805", publicationDate: null };
    await harvestPaper(db, mockDeps({ paper: vi.fn(async () => metaNullDate) }), p.id);

    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    // arXiv 1810 → 2018-10-01 로 채워져야 한다
    expect(got.publicationDate).toBe("2018-10-01");
  });

  it("S2가 publicationDate null이고 기존 값이 있으면 기존 값을 보존한다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      title: "BERT", s2Id: "s2-bert", arxivId: "1810.04805",
      publicationDate: "2018-10-11", // 정밀한 날짜가 이미 있음
    }).returning();

    const metaNullDate: PaperMeta = { ...META, s2Id: "s2-bert", arxivId: "1810.04805", publicationDate: null };
    await harvestPaper(db, mockDeps({ paper: vi.fn(async () => metaNullDate) }), p.id);

    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    // 기존 정밀 날짜 보존 (arXiv 폴백이 덮으면 안 됨)
    expect(got.publicationDate).toBe("2018-10-11");
  });

  it("S2가 publicationDate null이고 arXiv ID도 없으면 null 유지", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      title: "비-arXiv 논문", s2Id: "s2-noarxiv", arxivId: null,
      publicationDate: null,
    }).returning();

    const metaNullDate: PaperMeta = { ...META, s2Id: "s2-noarxiv", arxivId: null, publicationDate: null };
    await harvestPaper(db, mockDeps({ paper: vi.fn(async () => metaNullDate) }), p.id);

    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(got.publicationDate).toBeNull();
  });
});

describe("harvestPaper — 교정은 재수확을 이긴다(저자 스펙 §8.3 계약 테스트)", () => {
  it("교정된 저자(s2AuthorId=NEW·aliases=[OLD])에 S2가 OLD를 다시 줘도 paper_authors.authorId 불변·새 행 0", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", s2Id: "s2-seed" }).returning();
    const [vaswani] = await db.insert(authors).values({
      name: "Ashish Vaswani", slug: "ashish-vaswani", s2AuthorId: "1741101-real", s2IdAliases: ["1741101"],
    }).returning();
    await db.insert(paperAuthors).values({ paperId: p.id, authorId: vaswani.id, position: 0 });

    await harvestPaper(db, mockDeps(), p.id); // META.authors[0].authorId === "1741101"(옛 id)

    const links = await db.select().from(paperAuthors).where(eq(paperAuthors.paperId, p.id));
    expect(links.find((l) => l.position === 0)?.authorId).toBe(vaswani.id);
    const all = await db.select().from(authors);
    expect(all).toHaveLength(2); // Vaswani(기존) + Shazeer(신규)뿐 — 옛 id로 새 행이 생기지 않는다
    const [again] = await db.select().from(authors).where(eq(authors.id, vaswani.id));
    expect(again.s2AuthorId).toBe("1741101-real");
    expect(again.s2IdAliases).toEqual(["1741101"]);
  });
});
