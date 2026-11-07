/**
 * unresolved 포착 행 자동 연결(2026-10-19 실사고 — 제목 포착이 unresolved로 남은 뒤 같은 논문이 arXiv ID로 들어왔다).
 * 인입 metadata 단계가 제목을 확정한 직후 linkUnresolvedCaptures로 같은 제목(정규화 · ref 끝의 출처 꼬리는 뗀 것도)의 unresolved 행을 잇는다(PGlite · 실 네트워크 0).
 */
import { describe, it, expect, vi } from "vitest";
import os from "node:os";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { paperCaptures, papers } from "@/db/schema";
import { capturesMatchingTitle, linkUnresolvedCaptures } from "@/capture/link";
import { countUnresolvedCaptures } from "@/capture/ledger";
import { makeSteps } from "@/ingest/steps";
import type { PaperMeta } from "@/ingest/semantic-scholar";

const TITLE = "BAT: Learning to Reason about Spatial Sounds with Large Language Models";

describe("capturesMatchingTitle(순수)", () => {
  it("정규화 제목 완전 일치만 · 빈 제목은 아무것도 안 고른다", () => {
    const rows = [
      { id: "a", refRaw: "bat - learning to reason about spatial sounds with large language models" },
      { id: "b", refRaw: "BAT: Learning to Reason" },
      { id: "c", refRaw: "2402.01591" },
    ];
    expect(capturesMatchingTitle(rows, TITLE)).toEqual(["a"]);
    expect(capturesMatchingTitle(rows, null)).toEqual([]);
    expect(capturesMatchingTitle(rows, " :: ")).toEqual([]);
  });

  it("끝의 저자·연도 꼬리는 떼고 비교한다(원장의 실제 ref 모양) · 연도 없는 괄호·다른 제목은 잇지 않는다", () => {
    const rows = [
      { id: "author", refRaw: `${TITLE} (Yang, Liu, 2024)` },
      { id: "venue", refRaw: `${TITLE} (NeurIPS 2024).` },
      { id: "nested", refRaw: `${TITLE} (Sensors 2024, 21(19), 6528)` },
      { id: "url", refRaw: `${TITLE} (Yang et al., 2024) https://example.org/bat` },
      { id: "no-year", refRaw: `${TITLE} (Extended Abstract)` },
      { id: "other", refRaw: "Some Other Paper (Yang, Liu, 2024)" },
    ];
    expect(capturesMatchingTitle(rows, TITLE)).toEqual(["author", "venue", "nested", "url"]);
  });

  it("제목 자체가 연도 괄호로 끝나면 원문 그대로도 잇는다 · 꼬리를 떼도 제목과 다르면 잇지 않는다", () => {
    const title = "SemEval-2017 Task 1: Semantic Textual Similarity (SemEval 2017)";
    expect(capturesMatchingTitle([{ id: "a", refRaw: title }], title)).toEqual(["a"]);
    expect(capturesMatchingTitle([{ id: "b", refRaw: "Task 1: Semantic Textual Similarity (2017)" }], title)).toEqual([]);
  });
});

async function seed() {
  const db = await createTestDb();
  const [paper] = await db.insert(papers).values({ firstPage: "x", pdfPath: "/x.pdf" }).returning();
  const [same, other, undone, sameToo] = await db.insert(paperCaptures).values([
    { refRaw: "BAT:  learning to reason about spatial sounds with large language models", resolvedBy: "none", why: "공간 오디오 LLM" },
    { refRaw: "Some Other Paper", resolvedBy: "none", why: "다른 이유" },
    { refRaw: TITLE, resolvedBy: "none", why: "무시한 포착", undoneAt: new Date(Date.UTC(2026, 9, 19, 4)) },
    { refRaw: TITLE, resolvedBy: "none", why: "같은 제목 두 번째 대화" },
  ]).returning();
  return { db, paper, same, other, undone, sameToo };
}

describe("linkUnresolvedCaptures", () => {
  it("제목 같은 unresolved 행은 이어지고(resolved_by title) · 다른 제목은 그대로 · 되돌린 행은 잇지 않는다 · 인박스 대기에서 빠진다", async () => {
    const { db, paper, same, other, undone, sameToo } = await seed();
    expect(await countUnresolvedCaptures(db)).toBe(3);
    expect(await linkUnresolvedCaptures(db, paper.id, TITLE)).toBe(2);
    const byId = new Map((await db.select().from(paperCaptures)).map((r) => [r.id, r]));
    expect(byId.get(same.id)).toMatchObject({ paperId: paper.id, resolvedBy: "title", undoneAt: null });
    expect(byId.get(sameToo.id)).toMatchObject({ paperId: paper.id, resolvedBy: "title" });
    expect(byId.get(other.id)).toMatchObject({ paperId: null, resolvedBy: "none" });
    expect(byId.get(undone.id)).toMatchObject({ paperId: null, resolvedBy: "none" });
    expect(await countUnresolvedCaptures(db)).toBe(1); // 인박스 수집 복구 카드는 "Some Other Paper" 하나만
    // 이은 행의 이유는 논문 why_note에 이어 쓴다(포착·인박스 재시도와 같은 규칙) — 두 행이면 두 번
    const [withWhy] = await db.select({ whyNote: papers.whyNote }).from(papers).where(eq(papers.id, paper.id));
    expect(withWhy.whyNote).toContain(same.why);
    expect(withWhy.whyNote).toContain(sameToo.why);
    expect(await linkUnresolvedCaptures(db, paper.id, TITLE)).toBe(0); // 다시 불러도 무해
    expect(await linkUnresolvedCaptures(db, paper.id, null)).toBe(0);
  });

  it("저자·연도 꼬리가 붙은 unresolved 행도 나중에 들어온 같은 논문에 이어진다(2026-11-07 실사례 ref) · 이유도 이어 쓴다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ firstPage: "x", pdfPath: "/x.pdf" }).returning();
    const [tailed] = await db.insert(paperCaptures).values({
      refRaw: "The Bubble Cursor: Enhancing Target Acquisition by Dynamic Resizing of the Cursor's Activation Area (Grossman, Balakrishnan, 2005)",
      resolvedBy: "none", why: "커서 확장 근거",
    }).returning();
    const title = "The bubble cursor: enhancing target acquisition by dynamic resizing of the cursor's activation area";
    expect(await linkUnresolvedCaptures(db, paper.id, title)).toBe(1);
    const [row] = await db.select().from(paperCaptures).where(eq(paperCaptures.id, tailed.id));
    expect(row).toMatchObject({ paperId: paper.id, resolvedBy: "title" });
    const [withWhy] = await db.select({ whyNote: papers.whyNote }).from(papers).where(eq(papers.id, paper.id));
    expect(withWhy.whyNote).toBe("커서 확장 근거");
  });

  it("metadata 단계가 제목을 확정하면 저절로 잇는다", async () => {
    const { db, paper, same, other } = await seed();
    const meta: PaperMeta = {
      s2Id: "s2-bat", title: TITLE, abstract: null, venue: null, publicationDate: "2024-02-02", arxivId: "2402.01591", authors: [],
      citationCount: null, influentialCitationCount: null, referenceCount: null, fieldsOfStudy: [], tldr: null, doi: null,
      openAccessPdfUrl: null, publicationVenue: null,
    };
    const steps = makeSteps({
      extractPdf: vi.fn(), citations: vi.fn(), references: vi.fn(), embed: vi.fn(),
      fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), storageDir: os.tmpdir(),
      resolve: vi.fn(async () => ({ meta, source: "arxiv_id" as const })),
    });
    await steps.metadata(db, paper.id);
    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.title).toBe(TITLE);
    const [a] = await db.select().from(paperCaptures).where(eq(paperCaptures.id, same.id));
    const [b] = await db.select().from(paperCaptures).where(eq(paperCaptures.id, other.id));
    expect(a).toMatchObject({ paperId: paper.id, resolvedBy: "title" });
    expect(b.paperId).toBeNull();
  });
});
