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
import { papers, paperAuthors, paperEvents, paperNotes } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";
import type { ResolvedMeta } from "@/ingest/resolve";
import type { PaperMeta } from "@/ingest/semantic-scholar";
import type { MetaSource } from "@/db/schema";

const META: PaperMeta = {
  s2Id: "s2-tr", title: "Attention Is All You Need", abstract: "a", venue: "NeurIPS",
  publicationDate: "2017-06-12", arxivId: "1706.03762",
  authors: [{ name: "Ashish Vaswani", affiliation: "Google Brain", authorId: null }],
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
    // resolveMetadataWithSource의 새 규칙(리뷰 라운드 1): override 힌트가 실패하면 그 자리에서 null —
    // 평상 순서(본문 ID·제목 매칭)로 내려가지 않는다. 여기서는 그 결과만 심어 스텝 쪽 계약을 검사한다.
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

  it("재해소는 파생 표를 전량 교체한다 — 이전 저자가 남지 않는다(steps.ts:146 규약)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x", pdfPath: "/x.pdf" }).returning();
    await resolving(META, "title_match").metadata(db, p.id);

    const other: PaperMeta = {
      ...META, s2Id: "s2-other", title: "정답 논문", arxivId: "2401.00001",
      authors: [{ name: "Other Author", affiliation: null, authorId: null }],
    };
    await resolving(other, "manual").metadata(db, p.id);

    const rows = await db
      .select({ affiliation: paperAuthors.affiliation })
      .from(paperAuthors)
      .where(eq(paperAuthors.paperId, p.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].affiliation).toBeNull(); // 구 "Google Brain" 행이 남지 않았다
  });
});
