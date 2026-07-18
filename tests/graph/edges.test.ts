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

describe("citation 캐시 폐지(07-18 단일 원천화) — rebuildEdgesForPaper는 citation 행을 만들지 않는다", () => {
  it("auto citations가 있어도 edges에 citation 타입 0 (지도·계보는 citations 직읽기)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "GPT-3", publicationDate: "2020-05" }).returning();
    const [b] = await db.insert(papers).values({ title: "Transformer", publicationDate: "2017-06" }).returning();
    await db.insert(citations).values({
      citingId: a.id, citedId: b.id, tier: "load", grade: 2, origin: "local", status: "auto", signals: {},
    });
    await rebuildEdgesForPaper(db, a.id);
    expect(await db.select().from(edges).where(eq(edges.type, "citation"))).toHaveLength(0);
  });

  it("잔존 캐시 행은 전량 교체에서 함께 사라진다(0024 정리와 같은 방향으로 수렴)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    const [src, dst] = orderedPair(a.id, b.id);
    await db.insert(edges).values({ srcId: src, dstId: dst, type: "citation", weight: 2 }); // 구 캐시 잔존 재현
    await rebuildEdgesForPaper(db, a.id); // 전량 교체 — citation 미생성이므로 소멸
    expect(await db.select().from(edges).where(eq(edges.type, "citation"))).toHaveLength(0);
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
