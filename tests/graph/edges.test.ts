import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, citations, edges, embeddings, wikiPages, wikiLinks } from "@/db/schema";
import { rebuildEdgesForPaper, orderedPair } from "@/graph/edges";
import { upsertEmbedding } from "@/embeddings/store";

describe("orderedPair", () => {
  it("두 id를 문자열 순으로 정렬한다", () => {
    expect(orderedPair("b", "a")).toEqual(["a", "b"]);
    expect(orderedPair("a", "b")).toEqual(["a", "b"]);
  });
});

describe("citationEdges (citations 1급 진실 기반 — §2.7)", () => {
  it("auto citation이 엣지로 변환된다 (weight = grade, 최소 1)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "GPT-3", publicationDate: "2020-05" }).returning();
    const [b] = await db.insert(papers).values({ title: "Transformer", publicationDate: "2017-06" }).returning();
    await db.insert(citations).values({
      citingId: a.id, citedId: b.id, tier: "load", grade: 2, origin: "local", status: "auto", signals: {},
    });
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
    expect(rows[0].weight).toBe(2); // grade 2
    const pair = [rows[0].srcId, rows[0].dstId].sort();
    expect(pair).toEqual([a.id, b.id].sort());
  });

  it("approved citation도 엣지가 된다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "BERT", publicationDate: "2018-10" }).returning();
    const [b] = await db.insert(papers).values({ title: "Transformer", publicationDate: "2017-06" }).returning();
    await db.insert(citations).values({
      citingId: a.id, citedId: b.id, tier: "nominal", grade: 1, origin: "local", status: "approved", signals: {},
    });
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
    expect(rows[0].weight).toBe(1); // grade 1
  });

  it("rejected citation은 엣지가 되지 않는다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    const [c] = await db.insert(papers).values({ title: "C" }).returning();
    await db.insert(citations).values({
      citingId: a.id, citedId: b.id, tier: "load", grade: 2, origin: "local", status: "auto", signals: {},
    });
    await db.insert(citations).values({
      citingId: a.id, citedId: c.id, tier: "nominal", grade: 0, origin: "local", status: "rejected", signals: {},
    });
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1); // c는 제외
    expect(rows[0].weight).toBe(2);
  });

  it("pending citation은 엣지가 되지 않는다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await db.insert(citations).values({
      citingId: a.id, citedId: b.id, tier: "nominal", grade: 1, origin: "local", status: "pending", signals: {},
    });
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(0);
  });

  it("grade 0은 weight 1로 클램프된다 (최소 1 보장)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await db.insert(citations).values({
      citingId: a.id, citedId: b.id, tier: "nominal", grade: 0, origin: "local", status: "auto", signals: {},
    });
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
    expect(rows[0].weight).toBe(1); // Math.max(1, 0) = 1
  });

  it("grade 3은 weight 3으로 승계된다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await db.insert(citations).values({
      citingId: a.id, citedId: b.id, tier: "load", grade: 3, origin: "local", status: "auto", signals: {},
    });
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
    expect(rows[0].weight).toBe(3);
  });

  it("인바운드 citation(cited=나)도 엣지가 된다 — 무방향 정규화 유지", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    // b가 a를 인용 (a가 피인용)
    await db.insert(citations).values({
      citingId: b.id, citedId: a.id, tier: "load", grade: 2, origin: "local", status: "auto", signals: {},
    });
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
    expect(rows[0].weight).toBe(2);
    const pair = [rows[0].srcId, rows[0].dstId].sort();
    expect(pair).toEqual([a.id, b.id].sort());
  });

  it("양끝 어느 쪽을 나중에 rebuild해도 엣지가 정확히 하나 보존된다 (순서 무관 수렴 · idempotent)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await db.insert(citations).values({
      citingId: a.id, citedId: b.id, tier: "load", grade: 3, origin: "local", status: "auto", signals: {},
    });
    await rebuildEdgesForPaper(db, a.id); // 아웃바운드로 생성
    await rebuildEdgesForPaper(db, b.id); // b의 전량교체가 인바운드로 재생성해야 함
    await rebuildEdgesForPaper(db, a.id); // 재실행 idempotent
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
    expect(rows[0].weight).toBe(3);
  });
});

describe("rebuildEdgesForPaper — semantic", () => {
  it("임베딩 유사도 상위 논문과 semantic 엣지를 만든다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await upsertEmbedding(db, a.id, "m", [1, 0, 0]);
    await upsertEmbedding(db, b.id, "m", [0.95, 0.05, 0]); // 매우 유사
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "semantic"));
    expect(rows).toHaveLength(1);
    const [src, dst] = [a.id, b.id].sort();
    expect(rows[0].srcId).toBe(src);
    expect(rows[0].dstId).toBe(dst);
  });

  it("유사도가 임계값 미만이면 엣지를 만들지 않는다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await upsertEmbedding(db, a.id, "m", [1, 0, 0]);
    await upsertEmbedding(db, b.id, "m", [0, 1, 0]); // 직교(유사도 0)
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "semantic"));
    expect(rows).toHaveLength(0);
  });

  it("이 논문에 임베딩이 없으면 semantic 엣지 없음", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await upsertEmbedding(db, b.id, "m", [1, 0, 0]);
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "semantic"));
    expect(rows).toHaveLength(0);
  });
});

describe("rebuildEdgesForPaper — wiki 공동참조", () => {
  it("같은 개념을 링크한 두 논문 페이지를 wiki 엣지로 잇는다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "Paper A" }).returning();
    const [b] = await db.insert(papers).values({ title: "Paper B" }).returning();
    await db.insert(wikiPages).values([
      { slug: "paper-a", type: "paper", title: "Paper A", content: "[[transformer]]", paperId: a.id },
      { slug: "paper-b", type: "paper", title: "Paper B", content: "[[transformer]]", paperId: b.id },
    ]);
    await db.insert(wikiLinks).values([
      { fromSlug: "paper-a", toSlug: "transformer" },
      { fromSlug: "paper-b", toSlug: "transformer" },
    ]);
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "wiki"));
    expect(rows).toHaveLength(1);
    const [src, dst] = [a.id, b.id].sort();
    expect(rows[0].srcId).toBe(src);
    expect(rows[0].dstId).toBe(dst);
    expect(rows[0].weight).toBe(1); // 공유 개념 1개
  });

  it("공유 개념 수가 가중치가 된다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "Paper A" }).returning();
    const [b] = await db.insert(papers).values({ title: "Paper B" }).returning();
    await db.insert(wikiPages).values([
      { slug: "paper-a", type: "paper", title: "A", content: "x", paperId: a.id },
      { slug: "paper-b", type: "paper", title: "B", content: "x", paperId: b.id },
    ]);
    await db.insert(wikiLinks).values([
      { fromSlug: "paper-a", toSlug: "transformer" },
      { fromSlug: "paper-a", toSlug: "attention" },
      { fromSlug: "paper-b", toSlug: "transformer" },
      { fromSlug: "paper-b", toSlug: "attention" },
    ]);
    await rebuildEdgesForPaper(db, a.id);
    const [row] = await db.select().from(edges).where(eq(edges.type, "wiki"));
    expect(row.weight).toBe(2);
  });

  it("공유 개념이 없으면 wiki 엣지 없음", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await db.insert(wikiPages).values([
      { slug: "paper-a", type: "paper", title: "A", content: "x", paperId: a.id },
      { slug: "paper-b", type: "paper", title: "B", content: "x", paperId: b.id },
    ]);
    await db.insert(wikiLinks).values([
      { fromSlug: "paper-a", toSlug: "rnn" },
      { fromSlug: "paper-b", toSlug: "cnn" },
    ]);
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "wiki"));
    expect(rows).toHaveLength(0);
  });

  it("이 논문에 위키 페이지가 없으면 wiki 엣지 없음", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "wiki"));
    expect(rows).toHaveLength(0);
  });
});
