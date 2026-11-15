import { describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import {
  papers, authors, paperAuthors, paperReferences, paperReception, paperEvents, paperCitationHistory,
} from "@/db/schema";
import {
  harvestPaper, harvestBatch, harvestAuthorProfiles, fillS2ForFallbackPapers,
  type HarvestDeps, type AuthorHarvestDeps,
} from "@/ingest/harvest";
import type {
  PaperMeta, ReferenceItem, ReceptionItem, AuthorDetails,
} from "@/ingest/semantic-scholar";
import type { AuthorPaperSnap } from "@/db/schema";
import { citationMilestoneHighWater } from "@/events/paper-events";

// 기록 갱신 고수위 질의만 갈아끼울 수 있게 감싼다(기본은 실제 구현 그대로 — 방출 실패 격리 it가 한 번 던지게 한다).
vi.mock("@/events/paper-events", async (importOriginal) => {
  const m = await importOriginal<typeof import("@/events/paper-events")>();
  return { ...m, citationMilestoneHighWater: vi.fn(m.citationMilestoneHighWater) };
});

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
    { name: "Ashish Vaswani", affiliation: "Google", affiliations: ["Google"], authorId: "1741101" },
    { name: "Noam Shazeer", affiliation: "Google", affiliations: ["Google"], authorId: "2827616" },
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

describe("harvestPaper — S2가 참고문헌 0건이면 기존 행을 지우지 않는다(10-04: PDF 폴백분이 재수확에 사라졌다)", () => {
  it("PDF 서지 파싱분(source pdf)이 남는다 — 계량·시도 시각은 갱신", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "Tech report", s2Id: "s2-report" }).returning();
    await db.insert(paperReferences).values([
      { paperId: p.id, citedTitle: "Ref from PDF 1", source: "pdf" as const },
      { paperId: p.id, citedTitle: "Ref from PDF 2", source: "pdf" as const },
    ]);
    await harvestPaper(db, mockDeps({ references: vi.fn(async () => []) }), p.id);
    const refs = await db.select().from(paperReferences).where(eq(paperReferences.paperId, p.id));
    expect(refs.map((r) => r.source)).toEqual(["pdf", "pdf"]);
    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(got.s2FetchedAt).toBeInstanceOf(Date);
    expect(got.citationCount).toBe(120000);
  });
  it("S2가 1건 이상 주면 전량 교체(PDF분 포함)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "Now indexed", s2Id: "s2-now" }).returning();
    await db.insert(paperReferences).values({ paperId: p.id, citedTitle: "Ref from PDF", source: "pdf" as const });
    await harvestPaper(db, mockDeps(), p.id);
    const refs = await db.select().from(paperReferences).where(eq(paperReferences.paperId, p.id));
    expect(refs).toHaveLength(REFS.length);
    expect(refs.some((r) => r.source === "pdf")).toBe(false);
  });
});

describe("harvestPaper — 답이 바뀔 수 없으면 참고문헌·인용 맥락을 다시 받지 않는다(10-04)", () => {
  /** 한 번 완주시킨 논문(META 기준 referenceCount 40·citationCount 120000 · S2분 참고문헌 2 · 맥락 1). */
  async function harvestedOnce() {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", s2Id: "s2-seed" }).returning();
    const first = await harvestPaper(db, mockDeps(), p.id);
    expect(first).toEqual({ outcome: "done", refsSkipped: false, receptionSkipped: false }); // 지난 값 없음 → 둘 다 요청
    return { db, p };
  }

  it("두 수가 지난번과 같고 행이 이미 있으면 계량 1요청만 — 행은 그대로, 시각은 갱신", async () => {
    const { db, p } = await harvestedOnce();
    const [before] = await db.select().from(papers).where(eq(papers.id, p.id));
    const deps = mockDeps();
    expect(await harvestPaper(db, deps, p.id)).toEqual({ outcome: "done", refsSkipped: true, receptionSkipped: true });
    expect(deps.paper).toHaveBeenCalledTimes(1);
    expect(deps.references).not.toHaveBeenCalled();
    expect(deps.reception).not.toHaveBeenCalled();
    expect(await db.select().from(paperReferences).where(eq(paperReferences.paperId, p.id))).toHaveLength(REFS.length);
    expect(await db.select().from(paperReception).where(eq(paperReception.paperId, p.id))).toHaveLength(1);
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.s2FetchedAt!.getTime()).toBeGreaterThanOrEqual(before.s2FetchedAt!.getTime());
  });

  it("참고문헌 수만 달라지면 참고문헌만, 피인용 수만 달라지면 인용 맥락만 다시 받는다", async () => {
    const { db, p } = await harvestedOnce();
    const refsChanged = mockDeps({ paper: vi.fn(async () => ({ ...META, referenceCount: 41 })) });
    expect(await harvestPaper(db, refsChanged, p.id)).toEqual({ outcome: "done", refsSkipped: false, receptionSkipped: true });
    expect(refsChanged.references).toHaveBeenCalledTimes(1);
    expect(refsChanged.reception).not.toHaveBeenCalled();

    const citesChanged = mockDeps({ paper: vi.fn(async () => ({ ...META, referenceCount: 41, citationCount: 120_001 })) });
    expect(await harvestPaper(db, citesChanged, p.id)).toEqual({ outcome: "done", refsSkipped: true, receptionSkipped: false });
    expect(citesChanged.references).not.toHaveBeenCalled();
    expect(citesChanged.reception).toHaveBeenCalledTimes(1);
  });

  it("수가 같아도 S2분 참고문헌 행이 없으면(PDF 폴백분만) · 맥락 행이 없으면 요청한다 — S2가 나중에 색인했을 수 있다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers)
      .values({ title: "Tech report", s2Id: "s2-report", referenceCount: 40, citationCount: 120000 }).returning();
    await db.insert(paperReferences).values({ paperId: p.id, citedTitle: "Ref from PDF", source: "pdf" as const });
    const deps = mockDeps({ references: vi.fn(async () => []), reception: vi.fn(async () => []) });
    expect(await harvestPaper(db, deps, p.id)).toEqual({ outcome: "done", refsSkipped: false, receptionSkipped: false });
    expect(deps.references).toHaveBeenCalledTimes(1);
    expect(deps.reception).toHaveBeenCalledTimes(1);
    // S2 0건 응답 — PDF분 보존 규약은 그대로.
    expect((await db.select().from(paperReferences).where(eq(paperReferences.paperId, p.id))).map((r) => r.source)).toEqual(["pdf"]);
  });

  it("바뀐 수를 보고 보낸 요청이 실패하면 그 수를 쓰지 않는다 — 다음 회차가 '지난번과 같다'로 건너뛰지 않고 다시 받는다", async () => {
    const { db, p } = await harvestedOnce();
    const changed = { ...META, referenceCount: 41, citationCount: 120_001 };
    // ① 참고문헌 요청 실패 — 두 수 모두 지난 값 그대로.
    const refsFail = mockDeps({ paper: vi.fn(async () => changed), references: vi.fn(async () => { throw new Error("Semantic Scholar 503: busy"); }) });
    await expect(harvestPaper(db, refsFail, p.id)).rejects.toThrow("503");
    let [row] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect([row.referenceCount, row.citationCount]).toEqual([40, 120000]);
    // ② 인용 맥락 요청 실패 — 참고문헌은 받았으니 그 수는 쓰고, 피인용 수는 지난 값 그대로.
    const recFail = mockDeps({ paper: vi.fn(async () => changed), reception: vi.fn(async () => { throw new Error("Semantic Scholar 503: busy"); }) });
    await expect(harvestPaper(db, recFail, p.id)).rejects.toThrow("503");
    [row] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect([row.referenceCount, row.citationCount]).toEqual([41, 120000]);
    // ③ 다음 회차 — 참고문헌은 건너뛰고(이미 받았다) 인용 맥락은 다시 받는다.
    const retry = mockDeps({ paper: vi.fn(async () => changed) });
    expect(await harvestPaper(db, retry, p.id)).toEqual({ outcome: "done", refsSkipped: true, receptionSkipped: false });
    [row] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect([row.referenceCount, row.citationCount]).toEqual([41, 120_001]);
  });

  it("harvestBatch 리포트에 건너뛴 수가 실린다", async () => {
    const { db } = await harvestedOnce();
    await db.insert(papers).values({ title: "새 논문", s2Id: "s2-new" });
    const report = await harvestBatch(db, mockDeps({ paper: vi.fn(async (s2Id: string) => ({ ...META, s2Id })) }), 10);
    expect([report.done, report.refsSkipped, report.receptionSkipped]).toEqual([2, 1, 1]);
  });
});

describe("harvestPaper — 씨앗 논문 전량 재수확 (§2.5)", () => {
  it("계량·저자·refs·reception을 갱신한다", async () => {
    const db = await createTestDb();
    // 씨앗 논문: s2Id 보유 + 기존 저자·refs·reception 행이 이미 존재(전량 교체 증명용).
    const [p] = await db.insert(papers).values({
      title: "옛 제목", s2Id: "s2-seed", venue: "옛 학회",
    }).returning();
    const [legacyAuthor] = await db.insert(authors).values({ name: "Ashish Vaswani", slug: "ashish-vaswani" }).returning();
    // 첫 쪽 소속이 이미 읽혀 있던 저자 행(소속 읽기 잡이 쓴 값 — 기관 스펙 §15.1)
    await db.insert(paperAuthors).values({
      paperId: p.id, authorId: legacyAuthor.id, position: 0, affiliation: "Google Brain", affiliations: ["Google Brain"],
    });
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
    const links = await db.select().from(paperAuthors).where(eq(paperAuthors.paperId, p.id)).orderBy(paperAuthors.position);
    expect(links).toHaveLength(2);
    // 재수확은 S2 소속 문자열("Google")을 paper_authors에 쓰지 않는다 — 같은 저자의 첫 쪽 소속을 옮기고 새 저자는 비어 있다(기관 스펙 §15.1).
    // S2 문자열은 비어 있던 authors.s2_affiliations로만 간다(표시만).
    expect(links.map((l) => [l.authorId, l.affiliation, l.affiliations])).toEqual([
      [legacyAuthor.id, "Google Brain", ["Google Brain"]],
      [links[1].authorId, null, []],
    ]);
    expect(allAuthors.map((a) => a.s2Affiliations)).toEqual([["Google"], ["Google"]]);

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

describe("harvestBatch — 결정적 실패에도 시도 시각(10-04 이월 정리)", () => {
  it("S2가 모른다(paper null — 404·본문 불량)면 s2FetchedAt만 찍고 missing으로 센다 → 다음 회차 머리에서 빠진다", async () => {
    const db = await createTestDb();
    const [gone] = await db.insert(papers).values({ title: "사라진 논문", s2Id: "s2-gone", citationCount: 77 }).returning();
    await db.insert(papers).values({ title: "old", s2Id: "s2-old", s2FetchedAt: new Date("2020-01-01") });
    const paperFn = vi.fn(async (s2Id: string) => (s2Id === "s2-gone" ? null : { ...META, s2Id }));
    const deps = mockDeps({ paper: paperFn });

    const first = await harvestBatch(db, deps, 1);
    expect([first.done, first.missing, first.failed.length, first.remaining]).toEqual([0, 1, 0, 0]);
    const [after] = await db.select().from(papers).where(eq(papers.id, gone.id));
    expect(after.s2FetchedAt).toBeInstanceOf(Date);
    expect(after.citationCount).toBe(77); // 다른 칸은 지난 값 그대로
    expect(deps.references).not.toHaveBeenCalled();

    const second = await harvestBatch(db, deps, 1);
    expect(paperFn.mock.calls.map((c) => c[0])).toEqual(["s2-gone", "s2-old"]); // 머리가 넘어갔다
    expect(second.done).toBe(1);
  });

  it("일시적 실패(throw — 429·5xx·네트워크)는 시각을 안 찍는다 → 다음 회차가 다시 머리에서 집는다", async () => {
    const db = await createTestDb();
    const [flaky] = await db.insert(papers).values({ title: "흔들림", s2Id: "s2-flaky" }).returning();
    await db.insert(papers).values({ title: "old", s2Id: "s2-old", s2FetchedAt: new Date("2020-01-01") });
    const paperFn = vi.fn(async (s2Id: string) => {
      if (s2Id === "s2-flaky") throw new Error("Semantic Scholar 503: busy");
      return { ...META, s2Id };
    });
    const deps = mockDeps({ paper: paperFn });

    const first = await harvestBatch(db, deps, 1);
    expect([first.done, first.missing, first.failed.length]).toEqual([0, 0, 1]);
    const [after] = await db.select().from(papers).where(eq(papers.id, flaky.id));
    expect(after.s2FetchedAt).toBeNull();

    await harvestBatch(db, deps, 1);
    expect(paperFn.mock.calls.map((c) => c[0])).toEqual(["s2-flaky", "s2-flaky"]);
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
    // 교정이 비운 프로필 칸에 옛 id 주인의 S2 문자열("Google")을 되채우지 않는다(paper-authors.ts ③ — S2 id 대조) · 대조가 맞는 새 저자는 채운다.
    expect(again.s2Affiliations).toEqual([]);
    const shazeer = all.find((a) => a.s2AuthorId === "2827616");
    expect(shazeer?.s2Affiliations).toEqual(["Google"]);
  });
});

describe("harvestAuthorProfiles — Top ∪ 서재 3편+ · 2호출/저자 · 개별 실패 무시 · number 반환(저자 스펙 §8.2)", () => {
  const DETAILS: AuthorDetails = { hIndex: 7, paperCount: 30, citationCount: 900, affiliations: ["OpenAI"], homepage: "https://h" };
  const PAPERS = { items: [{ s2Id: "x1", arxivId: null, title: "X1", year: 2026, venue: null, citationCount: 5 }] as AuthorPaperSnap[], truncated: false };
  function authorDeps(over: Partial<AuthorHarvestDeps> = {}): AuthorHarvestDeps {
    return { details: vi.fn(async () => DETAILS), papers: vi.fn(async () => PAPERS), ...over };
  }
  /** 논문 n편에 저자 전원을 붙인다 — 저자마다 n편. */
  async function seedShelf(db: Awaited<ReturnType<typeof createTestDb>>, names: string[], nPapers: number) {
    const ps = await db.insert(papers).values(Array.from({ length: nPapers }, (_, i) => ({ title: `P${i}` }))).returning();
    const as = await db.insert(authors).values(names.map((n) => ({ name: n, slug: n, s2AuthorId: `s2-${n}` }))).returning();
    for (const p of ps) for (const [i, a] of as.entries()) {
      await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: i });
    }
    return as;
  }

  it("대상 = Top 목록 ∪ 3편+(s2 보유): Top 10 밖의 3편+ 저자(author_fetched_at null = 교정 직후)도 포함, 0편·s2 없는 저자는 제외", async () => {
    const db = await createTestDb();
    // 3편에 11명 → Top 10(편수 동률·이름 asc)은 a01..a10, "zz-last"는 Top 밖이지만 3편+.
    const names = [...Array.from({ length: 10 }, (_, i) => `a${String(i + 1).padStart(2, "0")}`), "zz-last"];
    await seedShelf(db, names, 3);
    await db.insert(authors).values({ name: "no-papers", slug: "no-papers", s2AuthorId: "s2-none" }); // 0편
    const [noS2] = await db.insert(authors).values({ name: "no-s2", slug: "no-s2" }).returning();      // s2 없음·3편
    for (const p of await db.select().from(papers)) await db.insert(paperAuthors).values({ paperId: p.id, authorId: noS2.id, position: 99 });

    const deps = authorDeps();
    const n = await harvestAuthorProfiles(db, deps, 0);
    expect(n).toBe(11);
    const called = vi.mocked(deps.details).mock.calls.map((c) => c[0]).sort();
    expect(called).toEqual(names.map((x) => `s2-${x}`).sort());
    expect(called).not.toContain("s2-none");
    const [zz] = await db.select().from(authors).where(eq(authors.name, "zz-last"));
    expect(zz.authorFetchedAt).toBeInstanceOf(Date); // Top 밖 3편+가 실제로 갱신됐다
  });

  it("저자마다 details+papers 2호출, 컬럼 6+스냅샷 기록(fetchedAt ISO·truncated 전달)", async () => {
    const db = await createTestDb();
    const [a] = await seedShelf(db, ["one"], 3);
    const deps = authorDeps({ papers: vi.fn(async () => ({ ...PAPERS, truncated: true })) });
    expect(await harvestAuthorProfiles(db, deps, 0)).toBe(1);
    expect(vi.mocked(deps.details)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deps.papers)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deps.papers).mock.calls[0][0]).toBe("s2-one");
    const [got] = await db.select().from(authors).where(eq(authors.id, a.id));
    expect([got.hIndex, got.paperCount, got.citationCount]).toEqual([7, 30, 900]);
    expect(got.s2Affiliations).toEqual(["OpenAI"]);
    expect(got.s2Homepage).toBe("https://h");
    expect(got.authorFetchedAt).toBeInstanceOf(Date);
    expect(got.profileSnapshot?.truncated).toBe(true);
    expect(got.profileSnapshot?.topCited.map((p) => p.s2Id)).toEqual(["x1"]);
    expect(got.profileSnapshot?.recent.map((p) => p.s2Id)).toEqual(["x1"]); // 2026 = 최근 2년(겹침 양쪽)
    expect(got.profileSnapshot?.fetchedAt).toBe(got.authorFetchedAt!.toISOString());
  });

  it("개별 실패(details throw·papers throw)는 무시하고 다음으로 — 반환은 실제 갱신 수", async () => {
    const db = await createTestDb();
    await seedShelf(db, ["ok", "bad-details", "bad-papers"], 3);
    const deps = authorDeps({
      details: vi.fn(async (id: string) => { if (id === "s2-bad-details") throw new Error("S2 500"); return DETAILS; }),
      papers: vi.fn(async (id: string) => { if (id === "s2-bad-papers") throw new Error("S2 500"); return PAPERS; }),
    });
    expect(await harvestAuthorProfiles(db, deps, 0)).toBe(1);
    const [ok] = await db.select().from(authors).where(eq(authors.name, "ok"));
    expect(ok.authorFetchedAt).toBeInstanceOf(Date);
    const [bad] = await db.select().from(authors).where(eq(authors.name, "bad-papers"));
    expect(bad.authorFetchedAt).toBeNull(); // 2호출 중 하나라도 실패하면 미갱신(부분 기록 없음)
  });

  it("Top 합집합 분기: 서재 1편(3편 미만)이라도 Top 목록에 오른 s2 보유 저자는 대상 — shelf 버킷이 못 잡는 자리", async () => {
    const db = await createTestDb();
    await seedShelf(db, ["three"], 3); // 3편 = shelf 버킷
    const [p0] = await db.select().from(papers);
    const [one] = await db.insert(authors).values({ name: "one-paper", slug: "one-paper", s2AuthorId: "s2-one-paper" }).returning();
    await db.insert(paperAuthors).values({ paperId: p0.id, authorId: one.id, position: 50 }); // 1편뿐

    const deps = authorDeps();
    expect(await harvestAuthorProfiles(db, deps, 0)).toBe(2);
    const called = vi.mocked(deps.details).mock.calls.map((c) => c[0]).sort();
    // 저자가 10명 미만이라 1편 저자도 전역 Top 10에 오른다 — 이 저자는 Top 루프로만 들어온다.
    expect(called).toEqual(["s2-one-paper", "s2-three"]);
    const [got] = await db.select().from(authors).where(eq(authors.id, one.id));
    expect(got.authorFetchedAt).toBeInstanceOf(Date);
  });

  it("details가 null(404 — 결정적)이면 papers를 부르지 않고 author_fetched_at만 찍는다(지표·스냅숏 그대로·갱신 수 0)", async () => {
    const db = await createTestDb();
    const [a] = await seedShelf(db, ["gone"], 3);
    await db.update(authors).set({ hIndex: 3 }).where(eq(authors.id, a.id));
    const deps = authorDeps({ details: vi.fn(async () => null) });
    expect(await harvestAuthorProfiles(db, deps, 0)).toBe(0);
    expect(vi.mocked(deps.papers)).not.toHaveBeenCalled();
    const [got] = await db.select().from(authors).where(eq(authors.id, a.id));
    expect(got.authorFetchedAt).toBeInstanceOf(Date);
    expect(got.hIndex).toBe(3);
    expect(got.profileSnapshot).toBeNull();
  });

  it("limit — author_fetched_at 오래된 순(null 먼저)·동률은 id로 머리 limit명만 돈다 · limit 없으면 전부", async () => {
    const db = await createTestDb();
    const as = await seedShelf(db, ["never-a", "never-b", "old", "mid", "fresh"], 3);
    const idOf = (n: string) => as.find((a) => a.name === n)!.id;
    const DAY = 86_400_000;
    for (const [name, days] of [["old", 9], ["mid", 5], ["fresh", 1]] as const) {
      await db.update(authors).set({ authorFetchedAt: new Date(Date.now() - days * DAY) }).where(eq(authors.id, idOf(name)));
    }
    const deps = authorDeps();
    expect(await harvestAuthorProfiles(db, deps, 0, 3)).toBe(3);
    // 미수확 둘(동률 — id 오름차순) → 가장 오래된 old. mid·fresh는 이번 회차 밖.
    const nevers = [idOf("never-a"), idOf("never-b")].sort().map((id) => `s2-${as.find((a) => a.id === id)!.name}`);
    expect(vi.mocked(deps.details).mock.calls.map((c) => c[0])).toEqual([...nevers, "s2-old"]);
    // 다음 회차 — 방금 받은 셋은 꼬리로 가고 mid → fresh가 머리.
    const next = authorDeps();
    expect(await harvestAuthorProfiles(db, next, 0, 2)).toBe(2);
    expect(vi.mocked(next.details).mock.calls.map((c) => c[0])).toEqual(["s2-mid", "s2-fresh"]);
    // limit 없음 = 전부(수동 수확 /api/harvest).
    const all = authorDeps();
    expect(await harvestAuthorProfiles(db, all, 0)).toBe(5);
  });

  it("일시 실패한 저자는 시각을 안 찍어 다음 회차 머리에 다시 온다 — 전원을 다시 받지 않는다", async () => {
    const db = await createTestDb();
    const as = await seedShelf(db, ["flaky", "b", "c", "d"], 3);
    const DAY = 86_400_000;
    // flaky가 가장 오래됨 → 첫 회차 머리.
    for (const [i, a] of as.entries()) {
      await db.update(authors).set({ authorFetchedAt: new Date(Date.now() - (a.name === "flaky" ? 30 : 10 - i) * DAY) }).where(eq(authors.id, a.id));
    }
    const failing = authorDeps({
      details: vi.fn(async (id: string) => { if (id === "s2-flaky") throw new Error("Semantic Scholar 429: slow"); return DETAILS; }),
    });
    expect(await harvestAuthorProfiles(db, failing, 0, 2)).toBe(1);
    const first = vi.mocked(failing.details).mock.calls.map((c) => c[0]);
    expect(first[0]).toBe("s2-flaky");
    expect(first).toHaveLength(2);
    // 다음 회차: 실패한 flaky가 다시 맨 앞, 그 뒤는 아직 안 돈 저자(첫 회차에 받은 저자는 꼬리).
    const ok = authorDeps();
    expect(await harvestAuthorProfiles(db, ok, 0, 2)).toBe(2);
    const second = vi.mocked(ok.details).mock.calls.map((c) => c[0]);
    expect(second[0]).toBe("s2-flaky");
    expect(second[1]).not.toBe(first[1]);
  });

  it("details가 던지면(일시적 — 429·5xx·네트워크) author_fetched_at을 안 찍는다", async () => {
    const db = await createTestDb();
    const [a] = await seedShelf(db, ["flaky"], 3);
    const deps = authorDeps({ details: vi.fn(async () => { throw new Error("Semantic Scholar 429: slow"); }) });
    expect(await harvestAuthorProfiles(db, deps, 0)).toBe(0);
    const [got] = await db.select().from(authors).where(eq(authors.id, a.id));
    expect(got.authorFetchedAt).toBeNull();
  });
});

/**
 * 폴백 논문의 S2 채움(2026-09-20 메타 폴백 사슬) — arxiv_api·pdf_only로 들어온 논문은 s2Id가 null이라
 * harvestBatch 대상 선정(isNotNull s2Id)에 영영 안 잡힌다. 주간 s2 스텝 **앞**에서 arXiv ID로 S2를
 * 한 번 두드려, S2가 나중에 색인하면 계량·venue가 저절로 따라 들어오게 한다.
 */
describe("fillS2ForFallbackPapers — s2Id null ∧ arxivId 있음 논문에 S2 1회 시도", () => {
  it("arxiv_api 논문: S2 칸을 채우고 meta_source를 'arxiv_id'로 정정하되 제목·초록은 arXiv 정본 유지", async () => {
    const db = await createTestDb();
    const [fallback] = await db
      .insert(papers)
      .values({
        title: "Gemini(arXiv 서지)", abstract: "arXiv 초록", arxivId: "2312.11805",
        metaSource: "arxiv_api", venue: null,
      })
      .returning();
    // 대상 아님 ① s2Id 보유(평상 재수확 몫) ② arxivId 없음(두드릴 식별자가 없다)
    await db.insert(papers).values({ title: "이미 S2", s2Id: "s2-have", arxivId: "1706.03762" });
    await db.insert(papers).values({ title: "식별자 없음", metaSource: "pdf_only" });

    const byArxivId = vi.fn(async (id: string) => ({ ...META, s2Id: "s2-gemini", arxivId: id }));
    const filled = await fillS2ForFallbackPapers(db, { byArxivId, paceMs: 0 }, 10);

    expect(filled).toBe(1);
    expect(byArxivId).toHaveBeenCalledTimes(1);
    expect(byArxivId).toHaveBeenCalledWith("2312.11805");

    const [after] = await db.select().from(papers).where(eq(papers.id, fallback.id));
    expect(after.s2Id).toBe("s2-gemini");
    expect(after.citationCount).toBe(120000);
    expect(after.influentialCitationCount).toBe(9000);
    expect(after.referenceCount).toBe(40);
    expect(after.fieldsOfStudy).toEqual(["Computer Science"]);
    expect(after.tldr).toBe("트랜스포머 한줄");
    expect(after.doi).toBe("10.1/x");
    expect(after.openAccessPdfUrl).toBe("https://x/pdf");
    expect(after.venue).toBe("NeurIPS");
    expect(after.s2FetchedAt).not.toBeNull();
    // arXiv ID로 S2를 얻었으니 그것이 곧 arxiv_id 경로다 — 배지가 걷힌다.
    expect(after.metaSource).toBe("arxiv_id");
    expect(after.title).toBe("Gemini(arXiv 서지)"); // arXiv 정본 무접촉
    expect(after.abstract).toBe("arXiv 초록");
    expect(await db.select().from(paperAuthors).where(eq(paperAuthors.paperId, fallback.id))).toHaveLength(0);
  });

  it("pdf_only 논문: 추정 제목·빈 초록·저자 0을 S2 값으로 갈아끼운다(추정 제목 영구 잔류 방지)", async () => {
    const db = await createTestDb();
    const [guessed] = await db
      .insert(papers)
      .values({ title: "1 Introduction", arxivId: "1706.03762", metaSource: "pdf_only" })
      .returning();

    const byArxivId = vi.fn(async (id: string) => ({ ...META, s2Id: "s2-attn", arxivId: id }));
    expect(await fillS2ForFallbackPapers(db, { byArxivId, paceMs: 0 }, 10)).toBe(1);

    const [after] = await db.select().from(papers).where(eq(papers.id, guessed.id));
    expect(after.title).toBe("Attention Is All You Need"); // 추정 제목이 S2 정본으로 교체
    expect(after.abstract).toBe("요약본");
    expect(after.publicationDate).toBe("2017-06-12");
    expect(after.metaSource).toBe("arxiv_id"); // 배지 소멸
    const links = await db
      .select({ authorId: paperAuthors.authorId, affiliations: paperAuthors.affiliations })
      .from(paperAuthors)
      .where(eq(paperAuthors.paperId, guessed.id));
    expect(links).toHaveLength(2); // metadata 스텝과 같은 resolveAuthor 경로로 전량 삽입
    // S2 소속 문자열은 첫 쪽 소속 칸에 쓰지 않고(기관 스펙 §15.1) 빈 authors.s2_affiliations로만 간다.
    expect(links.map((l) => l.affiliations)).toEqual([[], []]);
    expect((await db.select().from(authors)).map((a) => a.s2Affiliations)).toEqual([["Google"], ["Google"]]);
  });

  it("S2가 여전히 모르면(null·예외) 서지는 그대로 두되 **시도 시각**은 찍는다 — 다음 회전에서 뒤로 간다", async () => {
    const db = await createTestDb();
    const [miss] = await db.insert(papers).values({ title: "미색인", arxivId: "2312.11805" }).returning();
    const [boom] = await db.insert(papers).values({ title: "터짐", arxivId: "2401.00001" }).returning();

    const byArxivId = vi.fn(async (id: string) => {
      if (id === "2401.00001") throw new Error("S2 500");
      return null;
    });
    expect(await fillS2ForFallbackPapers(db, { byArxivId, paceMs: 0 }, 10)).toBe(0);

    for (const id of [miss.id, boom.id]) {
      const [row] = await db.select().from(papers).where(eq(papers.id, id));
      expect(row.s2Id).toBeNull();            // 서지는 무접촉 — 대상 자격(s2_id IS NULL) 유지
      expect(row.metaSource).toBeNull();      // 경로 정정도 성공했을 때만
      expect(row.s2FetchedAt).not.toBeNull(); // 폴백 논문에서 이 칸 = 마지막 S2 **시도** 시각
    }
  });

  it("회전: 미시도(null) 논문이 먼저 — 지난 회차에 실패한 논문은 뒤로 간다(굶김 방지)", async () => {
    const db = await createTestDb();
    // 오래전에 만들어졌지만 지난주 이미 시도해 실패한 논문 — createdAt 순서였다면 매주 예산을 먹는다.
    await db.insert(papers).values({
      title: "매주 실패하던 논문", arxivId: "2001.00001", metaSource: "pdf_only",
      s2FetchedAt: new Date("2026-09-13T00:00:00Z"),
    });
    // 아직 한 번도 시도 안 한 논문(s2FetchedAt null — nulls first).
    await db.insert(papers).values({ title: "아직 미시도", arxivId: "2312.11805", metaSource: "arxiv_api" });

    const byArxivId = vi.fn(async () => null);
    await fillS2ForFallbackPapers(db, { byArxivId, paceMs: 0 }, 1); // 예산 1편

    expect(byArxivId).toHaveBeenCalledWith("2312.11805");
    expect(byArxivId).toHaveBeenCalledTimes(1);
  });

  it("limit을 넘지 않는다(주간 예산)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "A", arxivId: "2301.00001" });
    await db.insert(papers).values({ title: "B", arxivId: "2301.00002" });
    const byArxivId = vi.fn(async () => null);
    await fillS2ForFallbackPapers(db, { byArxivId, paceMs: 0 }, 1);
    expect(byArxivId).toHaveBeenCalledTimes(1);
  });
});

describe("harvestPaper — 기록 갱신(citation_milestone) 방출(홈 스포트라이트 §3)", () => {
  const milestones = async (db: Awaited<ReturnType<typeof createTestDb>>) =>
    db.select().from(paperEvents).where(eq(paperEvents.kind, "citation_milestone"));

  it("이전 값 < 문턱 ≤ 새 값인 가장 큰 문턱 하나 · 이미 낸 문턱을 하락 후 복원으로 다시 넘어도 새 소식이 아니다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "M", s2Id: "s2-seed", citationCount: 9_000 }).returning();
    await harvestPaper(db, mockDeps(), p.id); // META.citationCount = 120000 → 1만·5만·10만을 한 번에 넘는다 → 10만 하나
    let evs = await milestones(db);
    expect(evs).toHaveLength(1);
    // fromAt = 이전 값을 읽은 시각 — 수확 이력이 없으면 적재 시각(createdAt)
    expect(evs[0].detail).toEqual({ threshold: 100_000, from: 9_000, to: 120_000, fromAt: p.createdAt.toISOString() });
    expect(evs[0].title.startsWith("M — 피인용 ")).toBe(true);

    await db.update(papers).set({ citationCount: 99_000 }).where(eq(papers.id, p.id)); // S2 수치가 내려갔다가
    await harvestPaper(db, mockDeps(), p.id);                                            // 다시 10만을 넘는다
    evs = await milestones(db);
    expect(evs).toHaveLength(1);
  });

  it("첫 관측(이전 값 null)은 방출하지 않는다 — 일괄 적재의 첫 수확은 문턱 통과가 아니다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "N", s2Id: "s2-seed" }).returning();
    await harvestPaper(db, mockDeps(), p.id);
    expect(await milestones(db)).toEqual([]);
  });

  it("이전 값 0도 방출하지 않는다(S2의 일시적 0 글리치에서 복원되는 것은 문턱 통과가 아니다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "Z", s2Id: "s2-seed", citationCount: 0 }).returning();
    await harvestPaper(db, mockDeps(), p.id);
    expect(await milestones(db)).toEqual([]);
  });

  it("이력이 있어도 더 큰 문턱은 방출한다(고수위 10만 → 50만 통과)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "H", s2Id: "s2-seed", citationCount: 90_000 }).returning();
    await harvestPaper(db, mockDeps(), p.id); // 90,000 → 120,000: 10만
    await harvestPaper(db, mockDeps({ paper: vi.fn(async () => ({ ...META, citationCount: 600_000 })) }), p.id); // 120,000 → 600,000: 50만
    const evs = await milestones(db);
    expect(evs.map((e) => (e.detail as { threshold: number }).threshold).sort((a, b) => a - b)).toEqual([100_000, 500_000]);
  });

  it("급증과 기록 갱신이 같은 수확에서 둘 다 나온다 — 의도된 동작(서로 다른 사실: 증가 폭 · 자릿수 문턱)", async () => {
    // 두 종류는 크기 척도가 달라(증가율 · 문턱 자릿수) 한 소식으로 합치지 않는다. 같은 논문에 카드 두 장이 서도
    // 선택 단계(덱 추첨 전 대상별 최고점 1장)가 홈에서 하나만 고른다.
    const db = await createTestDb();
    const [p] = await db.insert(papers)
      .values({ title: "B", s2Id: "s2-seed", citationCount: 9_000, createdAt: new Date(Date.now() - 30 * 86_400_000) })
      .returning();
    await harvestPaper(db, mockDeps(), p.id); // 9,000 → 120,000: Δ≥100 급증 + 10만 문턱
    const evs = await db.select().from(paperEvents).where(eq(paperEvents.paperId, p.id));
    expect(evs.map((e) => e.kind).sort()).toEqual(["citation_milestone", "citation_surge"]);
  });

  it("수확 시각이 비었으면(소속 읽기 잡의 재수확 요청) fromAt = 이전 값과 같은 수였던 마지막 관측 점 — 스냅숏의 다른 값 점은 건너뛴다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers)
      .values({ title: "R", s2Id: "s2-seed", citationCount: 9_000, s2FetchedAt: null, createdAt: new Date(Date.now() - 60 * 86_400_000) })
      .returning();
    const seen = new Date(Date.UTC(2026, 10, 1));
    await db.insert(paperCitationHistory).values([
      { paperId: p.id, observedAt: new Date(Date.UTC(2026, 9, 20)), citationCount: 9_000 },
      { paperId: p.id, observedAt: seen, citationCount: 9_000 },
      { paperId: p.id, observedAt: new Date(Date.UTC(2026, 10, 4)), citationCount: 9_400 }, // 스냅숏 잡의 점 — papers.citation_count는 그대로
    ]);
    await harvestPaper(db, mockDeps(), p.id); // 9,000 → 120,000: 급증 + 10만
    const evs = await db.select().from(paperEvents).where(eq(paperEvents.paperId, p.id));
    expect(evs.map((e) => (e.detail as { fromAt: string }).fromAt)).toEqual([seen.toISOString(), seen.toISOString()]);
  });

  it("급증·기록 갱신 detail에 이전 값을 읽은 시각 fromAt(ISO) — 직전 수확 시각(s2FetchedAt), 이력이 없으면 적재 시각", async () => {
    // 새 값의 시각은 이벤트 createdAt이다 — 두 시각이 카드의 "N일 사이(MM-DD~MM-DD)"가 된다(스펙 §5 요소 8).
    const db = await createTestDb();
    const loaded = new Date(Date.now() - 30 * 86_400_000);
    const [p] = await db.insert(papers)
      .values({ title: "W", s2Id: "s2-seed", citationCount: 9_000, createdAt: loaded })
      .returning();
    await harvestPaper(db, mockDeps(), p.id); // 9,000 → 120,000: 급증 + 10만
    const first = await db.select().from(paperEvents).where(eq(paperEvents.paperId, p.id));
    expect(first.map((e) => [e.kind, e.detail]).sort()).toEqual([
      ["citation_milestone", { threshold: 100_000, from: 9_000, to: 120_000, fromAt: loaded.toISOString() }],
      ["citation_surge", { from: 9_000, to: 120_000, fromAt: loaded.toISOString() }],
    ]);

    const [mid] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(mid.s2FetchedAt).not.toBeNull();
    await harvestPaper(db, mockDeps({ paper: vi.fn(async () => ({ ...META, citationCount: 600_000 })) }), p.id); // 급증 + 50만
    const second = (await db.select().from(paperEvents).where(eq(paperEvents.paperId, p.id)))
      .filter((e) => (e.detail as { to: number }).to === 600_000);
    expect(second).toHaveLength(2);
    for (const e of second) expect((e.detail as { fromAt: string }).fromAt).toBe(mid.s2FetchedAt!.toISOString());
  });

  it("기록 갱신 방출이 던져도(고수위 질의 실패) 수확의 나머지는 끝난다 — 경고 한 줄", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "F", s2Id: "s2-seed", citationCount: 9_000 }).returning();
    vi.mocked(citationMilestoneHighWater).mockRejectedValueOnce(new Error("pool exhausted"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await harvestPaper(db, mockDeps(), p.id);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain("pool exhausted");
    } finally {
      warn.mockRestore();
    }
    expect(await milestones(db)).toEqual([]);
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.s2FetchedAt).not.toBeNull(); // 저자·refs·reception까지 완주
    expect(await db.select().from(paperReferences).where(eq(paperReferences.paperId, p.id))).toHaveLength(REFS.length);
  });
});
