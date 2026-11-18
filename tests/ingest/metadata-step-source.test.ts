/**
 * 인박스 여정 §4.B — metadata 스텝이 **경로를 기록**하고, 중복 흡수 때 알림 한 줄을 남기고,
 * override 래치를 읽어 재해소한다(PGlite).
 *
 * override 래치(플랜 결정 A): ingest_jobs에 payload 칸이 없고 새 컬럼도 금지라, 요청은
 * `meta_source='manual' ∧ meta_confirmed_at IS NULL`이라는 **빈 조합**으로 전달된다.
 * 여기서는 그 조합을 직접 심어 스텝 쪽 계약만 검사한다(래치를 세우는 쪽은 requeue-review.test.ts).
 */
import { describe, it, expect, vi } from "vitest";
import os from "node:os";
import { eq } from "drizzle-orm";
import { createTestDb, seedMinimalNote } from "../helpers/db";
import { authors, papers, paperAuthors, paperEvents, paperNotes } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";
import type { ResolvedMeta } from "@/ingest/resolve";
import type { PaperMeta } from "@/ingest/semantic-scholar";
import type { MetaSource } from "@/db/schema";

const META: PaperMeta = {
  s2Id: "s2-tr", title: "Attention Is All You Need", abstract: "a", venue: "NeurIPS",
  publicationDate: "2017-06-12", arxivId: "1706.03762",
  authors: [{ name: "Ashish Vaswani", affiliation: "Google Brain", affiliations: ["Google Brain"], authorId: null }],
  citationCount: null, influentialCitationCount: null, referenceCount: null,
  fieldsOfStudy: [], tldr: null, doi: null, openAccessPdfUrl: null, publicationVenue: null,
};

type ResolveMock = (firstPage: string, arxivHint?: string | null, opts?: { override?: boolean }) => Promise<ResolvedMeta | null>;

function stepsWith(resolve: ResolveMock) {
  return makeSteps({
    extractPdf: vi.fn(), citations: vi.fn(), references: vi.fn(), embed: vi.fn(),
    fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), storageDir: os.tmpdir(),
    resolve: vi.fn(resolve),
  });
}

function resolving(meta: PaperMeta | null, source: MetaSource = "arxiv_id") {
  return stepsWith(async () => (meta ? { meta, source } : null));
}

describe("metadata 스텝 — meta_source 3경로 기록(§4.B)", () => {
  it("arxiv_id 경로: meta_source='arxiv_id'·meta_confirmed_at null(확인 카드 없음)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x", pdfPath: "/x.pdf" }).returning();
    await resolving(META, "arxiv_id").metadata(db, p.id);
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.status).toBe("ready");
    expect(after.metaSource).toBe("arxiv_id");
    expect(after.metaConfirmedAt).toBeNull();
  });

  it("S2 소속 문자열은 paper_authors에 쓰지 않고 빈 authors.s2_affiliations에만 채운다(기관 스펙 §15.1 — 그 칸은 첫 쪽 소속) · 이름만 온 S2 항목은 채우지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x", pdfPath: "/x.pdf" }).returning();
    const meta: PaperMeta = {
      ...META,
      authors: [
        { name: "Ashish Vaswani", affiliation: "Google Brain", affiliations: ["Google Brain", "University of Toronto"], authorId: "1741101" },
        { name: "Noam Shazeer", affiliation: "Google", affiliations: ["Google"], authorId: null }, // 저자 id 없이 이름만 — 대조 키가 없다
      ],
    };
    await resolving(meta, "arxiv_id").metadata(db, p.id);
    const rows = await db
      .select({ affiliation: paperAuthors.affiliation, affiliations: paperAuthors.affiliations })
      .from(paperAuthors)
      .where(eq(paperAuthors.paperId, p.id))
      .orderBy(paperAuthors.position);
    expect(rows).toEqual([{ affiliation: null, affiliations: [] }, { affiliation: null, affiliations: [] }]);
    const s2 = await db.select({ name: authors.name, s2: authors.s2Affiliations }).from(authors).orderBy(authors.name);
    expect(s2).toEqual([
      { name: "Ashish Vaswani", s2: ["Google Brain", "University of Toronto"] },
      { name: "Noam Shazeer", s2: [] },
    ]);
  });

  it("title_match 경로: meta_source='title_match'·미확인(확인 카드 대상)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x", pdfPath: "/x.pdf" }).returning();
    await resolving(META, "title_match").metadata(db, p.id);
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.metaSource).toBe("title_match");
    expect(after.metaConfirmedAt).toBeNull();
  });

  it("manual 경로: meta_source='manual'이면 meta_confirmed_at도 같이 채운다(사람이 곧 출처)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x", pdfPath: "/x.pdf" }).returning();
    await resolving(META, "manual").metadata(db, p.id);
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.metaSource).toBe("manual");
    expect(after.metaConfirmedAt).not.toBeNull();
  });

  it("해소 실패(needs_review)면 meta_source를 쓰지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x", pdfPath: "/x.pdf" }).returning();
    await resolving(null).metadata(db, p.id);
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.status).toBe("needs_review");
    expect(after.metaSource).toBeNull();
  });
});

/** 사슬 2·3단이 만든 메타 — S2 칸이 전부 null이다(arxiv-api.ts toArxivMeta·resolve.ts pdf_only). */
const META_ARXIV: PaperMeta = {
  s2Id: null, title: "Gemini: A Family of Highly Capable Multimodal Models", abstract: "보고서 초록",
  venue: null, publicationDate: "2023-12-19", arxivId: "2312.11805",
  authors: [
    { name: "Gemini Team", affiliation: null, affiliations: [], authorId: null },
    { name: "Rohan Anil", affiliation: null, affiliations: [], authorId: null },
  ],
  citationCount: null, influentialCitationCount: null, referenceCount: null,
  fieldsOfStudy: ["cs.CL"], tldr: null, doi: "10.48550/arXiv.2312.11805",
  openAccessPdfUrl: "https://arxiv.org/pdf/2312.11805", publicationVenue: null,
};

describe("metadata 스텝 — S2 없는 메타(arxiv_api·pdf_only) 저장", () => {
  it("arxiv_api: s2Id·s2FetchedAt는 null로 남고 나머지는 저장, 저자 목록의 사람만 링크되고(팀 이름 Gemini Team은 저자 행이 아니다 — 저자 스펙 §17.7) status ready", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x", pdfPath: "/x.pdf" }).returning();

    await resolving(META_ARXIV, "arxiv_api").metadata(db, p.id);

    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.status).toBe("ready");
    expect(after.metaSource).toBe("arxiv_api");
    expect(after.metaConfirmedAt).toBeNull(); // 배지만 — 사람에게 묻지 않는다
    expect(after.s2Id).toBeNull();
    // 주간 재수확(harvestBatch)은 s2Id 있는 논문만 집는다 — 여기서 s2FetchedAt을 찍으면
    // fillS2ForFallbackPapers가 나중에 S2를 채웠는지 아닌지를 구분할 근거가 사라진다.
    expect(after.s2FetchedAt).toBeNull();
    expect(after.title).toBe("Gemini: A Family of Highly Capable Multimodal Models");
    expect(after.arxivId).toBe("2312.11805");
    expect(after.fieldsOfStudy).toEqual(["cs.CL"]);
    expect(after.doi).toBe("10.48550/arXiv.2312.11805");
    expect(after.citationCount).toBeNull();

    const links = await db.select({ position: paperAuthors.position, name: authors.name }).from(paperAuthors)
      .innerJoin(authors, eq(authors.id, paperAuthors.authorId)).where(eq(paperAuthors.paperId, p.id));
    expect(links).toEqual([{ position: 0, name: "Rohan Anil" }]);
  });

  it("pdf_only: 제목만 있는 메타도 ready로 들어온다(arxivId·저자 없음 — 중복 검사 자체를 생략)", async () => {
    const db = await createTestDb();
    // 같은 처지(S2·arXiv 둘 다 없음)의 기존 논문 — 식별자가 없으니 서로 중복이 아니다.
    await db.insert(papers).values({ title: "다른 미확인 논문", status: "ready" });
    const [p] = await db.insert(papers).values({ firstPage: "제목 추정본", pdfPath: "/x.pdf" }).returning();

    const pdfOnly: PaperMeta = {
      ...META_ARXIV, title: "제목 추정본", abstract: null, arxivId: null, publicationDate: null,
      fieldsOfStudy: [], doi: null, openAccessPdfUrl: null, authors: [],
    };
    await resolving(pdfOnly, "pdf_only").metadata(db, p.id);

    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.status).toBe("ready");
    expect(after.metaSource).toBe("pdf_only");
    expect(after.title).toBe("제목 추정본");
    expect(after.s2Id).toBeNull();
    expect(after.s2FetchedAt).toBeNull();
    expect(await db.select().from(papers)).toHaveLength(2); // 흡수 없음
    expect(await db.select().from(paperAuthors).where(eq(paperAuthors.paperId, p.id))).toHaveLength(0);
  });

  it("s2Id가 둘 다 null이어도 arxivId가 다르면 흡수하지 않는다(NULL=NULL 오매칭 방지)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "다른 폴백 논문", arxivId: "1111.11111", status: "ready" });
    const [p] = await db.insert(papers).values({ firstPage: "x", pdfPath: "/x.pdf" }).returning();

    await resolving(META_ARXIV, "arxiv_api").metadata(db, p.id);

    expect(await db.select().from(papers)).toHaveLength(2);
    expect(await db.select().from(paperEvents)).toHaveLength(0);
  });

  it("s2Id가 null이어도 arxivId가 같으면 흡수한다(via 'arxiv_id')", async () => {
    const db = await createTestDb();
    const [existing] = await db
      .insert(papers)
      .values({ title: "Gemini(코퍼스)", arxivId: "2312.11805", status: "ready" })
      .returning();
    const [uploaded] = await db.insert(papers).values({ firstPage: "x" }).returning();

    await resolving(META_ARXIV, "arxiv_api").metadata(db, uploaded.id);

    expect(await db.select().from(papers).where(eq(papers.id, uploaded.id))).toHaveLength(0);
    const [ev] = await db.select().from(paperEvents);
    expect(ev.paperId).toBe(existing.id);
    expect((ev.detail as { via: string }).via).toBe("arxiv_id");
  });
});

describe("metadata 스텝 — 중복 흡수 알림(§3.2 absorbed_duplicate)", () => {
  it("arxivId 일치로 흡수하면 승자에 알림 한 줄(via 'arxiv_id'·패자 도착 시각·미확인)", async () => {
    const db = await createTestDb();
    const [existing] = await db
      .insert(papers)
      .values({ title: "Transformer(코퍼스)", arxivId: "1706.03762", status: "ready" })
      .returning();
    const [uploaded] = await db.insert(papers).values({ firstPage: "x" }).returning();

    await resolving(META, "arxiv_id").metadata(db, uploaded.id);

    expect(await db.select().from(papers).where(eq(papers.id, uploaded.id))).toHaveLength(0); // 흡수됨
    const events = await db.select().from(paperEvents);
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("absorbed_duplicate");
    expect(events[0].paperId).toBe(existing.id); // 알림은 살아남은 쪽에
    expect(events[0].acknowledgedAt).toBeNull(); // Home "정리" 블록이 집는 조건
    const detail = events[0].detail as { uploadedAt: string; via: string };
    expect(detail.via).toBe("arxiv_id");
    expect(new Date(detail.uploadedAt).getTime()).toBe(uploaded.createdAt.getTime());
  });

  it("s2Id만 일치(비-arXiv)로 흡수하면 via 's2_id'", async () => {
    const db = await createTestDb();
    const metaNoArxiv: PaperMeta = { ...META, arxivId: null, s2Id: "S1" };
    await db.insert(papers).values({ title: "S2-only(코퍼스)", s2Id: "S1", status: "ready" });
    const [uploaded] = await db.insert(papers).values({ firstPage: "x" }).returning();

    await resolving(metaNoArxiv, "title_match").metadata(db, uploaded.id);

    const [ev] = await db.select().from(paperEvents);
    expect((ev.detail as { via: string }).via).toBe("s2_id");
  });

  it("중복이 아니면 알림을 만들지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x" }).returning();
    await resolving(META, "arxiv_id").metadata(db, p.id);
    expect(await db.select().from(paperEvents)).toHaveLength(0);
  });
});

describe("metadata 스텝 — override 래치(결정 A)", () => {
  it("meta_source='manual' ∧ 미확인이면 resolve를 override:true로 부르고, 끝나면 래치가 소진된다", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({
        firstPage: "Wrong Paper\narXiv:1706.03762", pdfPath: "/x.pdf", status: "processing",
        arxivId: "2401.00001", metaSource: "manual", metaConfirmedAt: null,
      })
      .returning();

    const calls: Array<{ hint: string | null | undefined; opts: { override?: boolean } | undefined }> = [];
    const steps = stepsWith(async (_fp, hint, opts) => {
      calls.push({ hint, opts });
      return { meta: { ...META, arxivId: "2401.00001", s2Id: "s2-other", title: "정답 논문" }, source: "manual" };
    });
    await steps.metadata(db, p.id);

    expect(calls).toHaveLength(1);
    expect(calls[0].hint).toBe("2401.00001");
    expect(calls[0].opts?.override).toBe(true);

    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.title).toBe("정답 논문");
    expect(after.status).toBe("ready");
    expect(after.metaSource).toBe("manual");
    expect(after.metaConfirmedAt).not.toBeNull(); // 래치 소진 — 다음 재시도는 평상 순서
  });

  it("확인 끝난 manual 논문은 override 요청이 아니다(래치는 1회용)", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({
        firstPage: "x", pdfPath: "/x.pdf", arxivId: "2401.00001",
        metaSource: "manual", metaConfirmedAt: new Date(),
      })
      .returning();
    const calls: Array<{ override?: boolean }> = [];
    const steps = stepsWith(async (_fp, _hint, opts) => {
      calls.push(opts ?? {});
      return { meta: META, source: "arxiv_id" };
    });
    await steps.metadata(db, p.id);
    expect(calls[0].override).toBeFalsy();
  });

  it("override 재큐잉 뒤 힌트가 실패하면 needs_review — 래치와 사용자 arxivId를 보존한다" +
    "(리뷰 라운드 1: 방금 거부당한 title_match 오매칭을 되돌리지 않는다)", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({
        firstPage: "Wrong Paper", pdfPath: "/x.pdf", status: "processing",
        arxivId: "2401.00001", metaSource: "manual", metaConfirmedAt: null,
      })
      .returning();
    // 현행 사슬(2026-09-20): override 힌트가 S2에서 실패하면 **그 힌트로** arXiv API를 시도하고,
    // 그것도 실패하면 pdf_only로 착지한다(아래 다음 it이 그 경로). 여기는 첫 페이지 제목조차 못
    // 추정해 사슬 전체가 null인 경우 — 평상 순서(본문 ID·제목 매칭)로 내려가지 않는 규율은 그대로다.
    // 해소기 내부는 resolve-source.test.ts가 보고, 여기서는 그 결과만 심어 스텝 쪽 계약을 검사한다.
    const steps = stepsWith(async (_fp, hint, opts) => {
      expect(hint).toBe("2401.00001");
      expect(opts?.override).toBe(true);
      return null;
    });
    await steps.metadata(db, p.id);

    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.status).toBe("needs_review");
    expect(after.metaSource).toBe("manual");    // 래치 ① 보존 — 다음 재시도도 힌트 우선
    expect(after.metaConfirmedAt).toBeNull();    // 래치 ② 보존
    expect(after.arxivId).toBe("2401.00001");     // 사용자 입력 보존(사라지지 않는다)
  });

  it("override 힌트가 S2·arXiv 모두 실패해 pdf_only로 착지하면 ready·배지 — 래치는 소진되고 사용자 ID는 남는다", async () => {
    // §4.B의 의미 변화(2026-09-20): "[다른 논문]" 정정이 실패해도 더는 needs_review로 되돌아가지
    // 않는다 — 사슬 3단이 제목만이라도 붙여 ready로 보낸다. 사람이 다시 눌러야 할 버튼은 없고,
    // 화면은 "서지 미확인" 배지로만 말한다. metaConfirmedAt은 pdf_only라 null(manual일 때만 찍는다).
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({
        firstPage: "Some Unknown Report", pdfPath: "/x.pdf", status: "processing",
        arxivId: "9999.99999", metaSource: "manual", metaConfirmedAt: null,
      })
      .returning();

    const steps = stepsWith(async (_fp, hint, opts) => {
      expect(hint).toBe("9999.99999");
      expect(opts?.override).toBe(true);
      // 해소기가 override 힌트를 보존한 채 3단으로 착지한 결과(resolve-source.test.ts가 그 산출을 핀).
      return {
        meta: { ...META_ARXIV, title: "Some Unknown Report", abstract: null, publicationDate: null,
          arxivId: "9999.99999", fieldsOfStudy: [], doi: null, openAccessPdfUrl: null, authors: [] },
        source: "pdf_only",
      };
    });
    await steps.metadata(db, p.id);

    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.status).toBe("ready");          // 더는 needs_review가 아니다
    expect(after.metaSource).toBe("pdf_only");   // 래치 소진(manual ∧ 미확인 조합이 깨진다)
    expect(after.metaConfirmedAt).toBeNull();
    expect(after.arxivId).toBe("9999.99999");    // 사용자 입력 보존
    expect(after.title).toBe("Some Unknown Report");
    expect(after.s2Id).toBeNull();
    expect(after.s2FetchedAt).toBeNull();
  });

  it("override 재해소가 paper_notes를 지우지 않는다(§4.B — sourceHash 동일이면 유지)", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ firstPage: "x", pdfPath: "/x.pdf", arxivId: "2401.00001", metaSource: "manual", metaConfirmedAt: null })
      .returning();
    await seedMinimalNote(db, p.id);

    await resolving(META, "manual").metadata(db, p.id);

    const notes = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(notes).toHaveLength(1);
    expect(notes[0].sourceHash).toBe(`h-${p.id}`);
  });

  it("재해소는 파생 표를 전량 교체한다 — 이전 저자가 남지 않고 첫 쪽 읽기 원본이 비워진다(steps.ts metadata · paper-authors.ts)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x", pdfPath: "/x.pdf" }).returning();
    await resolving(META, "title_match").metadata(db, p.id);
    // 잘못 붙은 논문의 저자 목록으로 첫 쪽이 이미 읽혀 있었다(소속 읽기 잡 — 기관 스펙 §15.3).
    await db.update(paperAuthors).set({ affiliation: "Google Brain", affiliations: ["Google Brain"] }).where(eq(paperAuthors.paperId, p.id));
    await db.update(papers).set({
      printedAffiliations: {
        v: 1, status: "read", source: "llm", readAt: "2026-11-15T00:00:00.000Z", model: null, hasInfo: true, authorListMatches: false,
        unassigned: [], institutions: [{ name: "Google", unit: null, printed: "Google Brain", kind: "affiliation", authorPositions: [0] }],
      },
    }).where(eq(papers.id, p.id));

    const other: PaperMeta = {
      ...META, s2Id: "s2-other", title: "정답 논문", arxivId: "2401.00001",
      authors: [{ name: "Other Author", affiliation: null, affiliations: [], authorId: null }],
    };
    await resolving(other, "manual").metadata(db, p.id);

    const rows = await db
      .select({ name: authors.name, affiliation: paperAuthors.affiliation })
      .from(paperAuthors)
      .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
      .where(eq(paperAuthors.paperId, p.id));
    expect(rows).toEqual([{ name: "Other Author", affiliation: null }]); // 구 Vaswani·"Google Brain" 행이 남지 않았다
    // 위치 0의 저자가 바뀌었다 — 원본의 위치가 더는 맞지 않아 비운다(읽기 잡이 새 목록으로 다시 읽는다).
    const [after] = await db.select({ v: papers.printedAffiliations }).from(papers).where(eq(papers.id, p.id));
    expect(after.v).toBeNull();
  });
});
