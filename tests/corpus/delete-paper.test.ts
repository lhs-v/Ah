/** 논문 완전 삭제 — cascade + 명시 정리 5종 + 이웃 재계산 + PDF 파일 (07-19 근본 설계).
 * PGlite 통합(실 FK cascade 강제). 삭제 후 전 의존 테이블 잔존 0이 핵심 보증. */
import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTestDb } from "../helpers/db";
import { deletePaper } from "@/corpus/delete-paper";
import { rebuildEdgesForPaper } from "@/graph/edges";
import {
  papers, highlights, highlightAnswers, embeddings, edges, citations, citationMentions,
  edgeInsights, paperReception, paperReferences, paperEvents, paperAuthors, paperTasks,
  authors, tasks, wikiPages, wikiLinks, activityLog, classifyInbox, attentionCross,
} from "@/db/schema";
import { eq, or, and, sql } from "drizzle-orm";

const P = "11111111-1111-1111-1111-111111111111"; // 삭제 대상
const Q = "22222222-2222-2222-2222-222222222222"; // P를 인용하는 이웃
const R = "33333333-3333-3333-3333-333333333333"; // 별개 논문(공유 자원 보존 확인용)

/** P에 붙일 수 있는 모든 자식을 심는다. */
async function seedFullPaper(db: Awaited<ReturnType<typeof createTestDb>>) {
  await db.insert(papers).values([
    { id: P, title: "삭제될 논문", status: "ready", arxivId: "1111.11111" },
    { id: Q, title: "P를 인용하는 논문", status: "ready" },
    { id: R, title: "무관한 논문", status: "ready" },
  ]);
  // highlights + 자식 answer + attention_cross(P 자신)
  const [hl] = await db.insert(highlights).values({ paperId: P, page: 1, position: {}, selectedText: "밑줄" }).returning();
  await db.insert(highlightAnswers).values({ highlightId: hl.id, question: "q", answer: "a", provider: "x", model: "m" });
  await db.insert(attentionCross).values({ paperId: P, highlightId: hl.id, source: "reception", refId: "none", score: 0.5, hlCount: 1 });
  // embeddings
  await db.insert(embeddings).values({ paperId: P, model: "e", vector: [0.1, 0.2] });
  // citations 양방향 (P가 citing, P가 cited) + mentions + edge_insights
  await db.insert(citations).values([
    { citingId: P, citedId: R, tier: "nominal", grade: 0, signals: {}, origin: "local", status: "auto" },
    { citingId: Q, citedId: P, tier: "nominal", grade: 0, signals: {}, origin: "local", status: "auto" },
  ]);
  await db.insert(citationMentions).values([
    { citingId: P, citedId: R, ord: 0, sentence: "s", section: "method" },
    { citingId: Q, citedId: P, ord: 0, sentence: "s", section: "method" },
  ]);
  await db.insert(edgeInsights).values({ citingId: Q, citedId: P, insight: "i", model: "m" });
  // edges (P가 낀 것 — 정렬 PK 보장 위해 orderedPair)
  const ordered = (a: string, b: string) => (a <= b ? [a, b] : [b, a]);
  const [s1, d1] = ordered(P, R);
  await db.insert(edges).values({ srcId: s1, dstId: d1, type: "semantic", weight: 50 });
  // reception·references·events
  await db.insert(paperReception).values({ paperId: P, source: "s2_context", text: "recv" });
  await db.insert(paperReferences).values({ paperId: P });
  await db.insert(paperEvents).values({ paperId: P, kind: "venue_change", title: "출처 변경", detail: {} });
  // authors (공유 authors 행 + paper_authors 링크)
  const [au] = await db.insert(authors).values({ name: "공유 저자", slug: "shared-author" }).returning();
  await db.insert(paperAuthors).values({ paperId: P, authorId: au.id, position: 0 });
  // tasks (공유 tasks 행 + paper_tasks 링크)
  const [tk] = await db.insert(tasks).values({ cwcId: "t1", name: "T", slug: "t" }).returning();
  await db.insert(paperTasks).values({ paperId: P, taskId: tk.id });
  // wiki: paper 페이지 + 그 페이지가 낀 링크(양방향) + 무관한 concept 페이지/링크(보존 대상)
  await db.insert(wikiPages).values([
    { slug: "paper-p", type: "paper", title: "P", content: "c", paperId: P },
    { slug: "concept-x", type: "concept", title: "X", content: "c", paperId: null },
  ]);
  await db.insert(wikiLinks).values([
    { fromSlug: "paper-p", toSlug: "concept-x" }, // P 페이지발 — 삭제돼야
    { fromSlug: "concept-x", toSlug: "paper-p" }, // P 페이지착 — 삭제돼야
    { fromSlug: "concept-x", toSlug: "concept-y" }, // 무관 — 보존돼야
  ]);
  // activity_log(P) + classify_inbox(jsonb payload.paperId=P)
  await db.insert(activityLog).values({ action: "graph_update", detail: "P 관련", paperId: P });
  // 논문 몫 인박스 행(jsonb payload.paperId — FK 아님)도 이 논문 몫이면 같이 지워야 고아가 안 남는다.
  await db.insert(classifyInbox).values({ kind: "note_task_link", payload: { paperId: P }, status: "pending" });
  return { hlId: hl.id, authorId: au.id, taskId: tk.id };
}

describe("deletePaper — 전 의존 테이블 잔존 0 (T1)", () => {
  it("cascade 자식 17종을 papers 삭제로 모두 정리한다", async () => {
    const db = await createTestDb();
    await seedFullPaper(db);
    await deletePaper(db, P);

    expect((await db.select().from(papers).where(eq(papers.id, P)))).toHaveLength(0);
    // cascade 계열
    expect(await db.select().from(highlights).where(eq(highlights.paperId, P))).toHaveLength(0);
    expect(await db.select().from(highlightAnswers)).toHaveLength(0); // highlight 경유
    expect(await db.select().from(embeddings).where(eq(embeddings.paperId, P))).toHaveLength(0);
    expect(await db.select().from(citations).where(or(eq(citations.citingId, P), eq(citations.citedId, P)))).toHaveLength(0);
    expect(await db.select().from(citationMentions).where(or(eq(citationMentions.citingId, P), eq(citationMentions.citedId, P)))).toHaveLength(0);
    expect(await db.select().from(edgeInsights).where(or(eq(edgeInsights.citingId, P), eq(edgeInsights.citedId, P)))).toHaveLength(0);
    expect(await db.select().from(edges).where(or(eq(edges.srcId, P), eq(edges.dstId, P)))).toHaveLength(0);
    expect(await db.select().from(paperReception).where(eq(paperReception.paperId, P))).toHaveLength(0);
    expect(await db.select().from(paperReferences).where(eq(paperReferences.paperId, P))).toHaveLength(0);
    expect(await db.select().from(paperEvents).where(eq(paperEvents.paperId, P))).toHaveLength(0);
    expect(await db.select().from(paperAuthors).where(eq(paperAuthors.paperId, P))).toHaveLength(0);
    expect(await db.select().from(paperTasks).where(eq(paperTasks.paperId, P))).toHaveLength(0);
    expect(await db.select().from(attentionCross).where(eq(attentionCross.paperId, P))).toHaveLength(0);
  });

  it("cascade가 못 닿는 5종을 명시 정리한다", async () => {
    const db = await createTestDb();
    await seedFullPaper(db);
    await deletePaper(db, P);

    // wiki_pages: SET NULL 우회 — paperId=P 행 0
    expect(await db.select().from(wikiPages).where(eq(wikiPages.paperId, P))).toHaveLength(0);
    // wiki_links: P 페이지(paper-p)가 낀 링크 0 (양방향)
    expect(await db.select().from(wikiLinks).where(or(eq(wikiLinks.fromSlug, "paper-p"), eq(wikiLinks.toSlug, "paper-p")))).toHaveLength(0);
    // activity_log: paperId=P 고아 0 (삭제 로그는 paperId=null로 별도 존재)
    expect(await db.select().from(activityLog).where(eq(activityLog.paperId, P))).toHaveLength(0);
    // classify_inbox: jsonb payload.paperId=P 0
    expect(await db.select().from(classifyInbox).where(sql`${classifyInbox.payload}->>'paperId' = ${P}`)).toHaveLength(0);
  });

  it("공유 자원·무관 논문은 보존한다 (T2)", async () => {
    const db = await createTestDb();
    const { authorId, taskId } = await seedFullPaper(db);
    await deletePaper(db, P);

    expect(await db.select().from(papers).where(eq(papers.id, R))).toHaveLength(1); // 무관 논문
    expect(await db.select().from(authors).where(eq(authors.id, authorId))).toHaveLength(1); // 공유 저자
    expect(await db.select().from(tasks).where(eq(tasks.id, taskId))).toHaveLength(1); // 공유 태스크
    // 무관 concept 페이지·링크 보존
    expect(await db.select().from(wikiPages).where(eq(wikiPages.slug, "concept-x"))).toHaveLength(1);
    expect(await db.select().from(wikiLinks).where(and(eq(wikiLinks.fromSlug, "concept-x"), eq(wikiLinks.toSlug, "concept-y")))).toHaveLength(1);
    // 삭제 감사 로그 1건(paperId null — 대상이 사라짐)
    const logs = await db.select().from(activityLog).where(sql`${activityLog.detail} like '논문 삭제%'`);
    expect(logs.length).toBeGreaterThanOrEqual(1);
    expect(logs[0].paperId).toBeNull();
  });

  it("없는 id는 not_found(멱등 — throw 안 함) (T6)", async () => {
    const db = await createTestDb();
    await seedFullPaper(db);
    expect(await deletePaper(db, "99999999-9999-9999-9999-999999999999")).toEqual({ ok: false, reason: "not_found" });
    await deletePaper(db, P);
    expect(await deletePaper(db, P)).toEqual({ ok: false, reason: "not_found" }); // 재삭제 무해
  });
});

describe("deletePaper — 이웃 semantic top-K 복원 (T3)", () => {
  it("삭제로 빈 이웃 슬롯을 다음 순위가 채운다", async () => {
    const db = await createTestDb();
    // 동일 벡터 3편 — 서로 최근접. rebuildEdgesForPaper가 top-K 이웃 엣지를 만든다.
    const [x] = await db.insert(papers).values({ title: "X", status: "ready" }).returning();
    const [y] = await db.insert(papers).values({ title: "Y", status: "ready" }).returning();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    for (const id of [x.id, y.id, p.id]) await db.insert(embeddings).values({ paperId: id, model: "e", vector: [1, 0, 0] });
    // X의 이웃 엣지 생성 → (X,Y)·(X,P) semantic
    await rebuildEdgesForPaper(db, x.id);
    const before = await db.select().from(edges).where(or(eq(edges.srcId, x.id), eq(edges.dstId, x.id)));
    expect(before.length).toBeGreaterThan(0);

    await deletePaper(db, p.id);

    // P가 낀 엣지 0, X는 여전히 Y와 연결(이웃 재계산 증명)
    expect(await db.select().from(edges).where(or(eq(edges.srcId, p.id), eq(edges.dstId, p.id)))).toHaveLength(0);
    const xEdges = await db.select().from(edges).where(or(eq(edges.srcId, x.id), eq(edges.dstId, x.id)));
    const xNeighbors = new Set(xEdges.flatMap((e) => [e.srcId, e.dstId]).filter((n) => n !== x.id));
    expect(xNeighbors.has(y.id)).toBe(true); // 빈 슬롯을 Y가 채움
    expect(xNeighbors.has(p.id)).toBe(false);
  });
});

describe("deletePaper — 인용자 attention_cross 무효화 (T4)", () => {
  it("삭제 논문을 인용하던 Q의 stale refId를 제거한다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P(피인용)", status: "ready" }).returning();
    const [q] = await db.insert(papers).values({ title: "Q(인용자)", status: "ready" }).returning();
    // Q가 P를 인용(mention) + Q에 highlight + Q의 캐시에 P를 가리키는 refId
    await db.insert(citationMentions).values({ citingId: q.id, citedId: p.id, ord: 0, sentence: "we cite P", section: "method" });
    const [hl] = await db.insert(highlights).values({ paperId: q.id, page: 1, position: {}, selectedText: "밑줄" }).returning();
    await db.insert(attentionCross).values({ paperId: q.id, highlightId: hl.id, source: "mention", refId: `${p.id}:0`, score: 0.9, hlCount: 1 });

    await deletePaper(db, p.id);

    // Q 캐시에 P를 가리키는 refId(P:0)가 사라졌다(선삭제 후 재계산 — P mention은 cascade로 사라짐)
    const qCache = await db.select().from(attentionCross).where(eq(attentionCross.paperId, q.id));
    expect(qCache.some((c) => c.refId.startsWith(`${p.id}:`))).toBe(false);
  });
});

describe("deletePaper — PDF 파일 삭제 (T5)", () => {
  it("pdfPath 파일을 삭제한다", async () => {
    const db = await createTestDb();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-del-"));
    const pdfPath = path.join(dir, "p.pdf");
    fs.writeFileSync(pdfPath, "%PDF");
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", pdfPath }).returning();
    await deletePaper(db, p.id);
    expect(fs.existsSync(pdfPath)).toBe(false);
  });

  it("pdfPath null이거나 파일이 이미 없어도 삭제 성공(throw 없음)", async () => {
    const db = await createTestDb();
    const [p1] = await db.insert(papers).values({ title: "무PDF", status: "ready" }).returning();
    expect(await deletePaper(db, p1.id)).toEqual({ ok: true });
    const [p2] = await db.insert(papers).values({ title: "유령경로", status: "ready", pdfPath: "/nonexistent/x.pdf" }).returning();
    expect(await deletePaper(db, p2.id)).toEqual({ ok: true });
  });
});
