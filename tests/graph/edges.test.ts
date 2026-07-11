import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, paperReferences, edges, embeddings, wikiPages, wikiLinks } from "@/db/schema";
import { rebuildEdgesForPaper, orderedPair } from "@/graph/edges";
import { upsertEmbedding } from "@/embeddings/store";

describe("orderedPair", () => {
  it("두 id를 문자열 순으로 정렬한다", () => {
    expect(orderedPair("b", "a")).toEqual(["a", "b"]);
    expect(orderedPair("a", "b")).toEqual(["a", "b"]);
  });
});

describe("citationEdges (references 기반 — 그래프 2.0 §3.1)", () => {
  it("아웃바운드: 내 references가 DB 논문과 arxivId로 매칭되면 엣지가 생긴다", async () => {
    const db = await createTestDb();
    const [gpt3] = await db.insert(papers).values({ title: "GPT-3", s2Id: "s2-gpt3", publicationDate: "2020-05" }).returning();
    const [transformer] = await db.insert(papers).values({ title: "Transformer", arxivId: "1706.03762", publicationDate: "2017-06" }).returning();
    await db.insert(paperReferences).values({ paperId: gpt3.id, citedArxivId: "1706.03762", intent: "methodology" });
    await rebuildEdgesForPaper(db, gpt3.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
    expect(rows[0].weight).toBe(3); // methodology
    const pair = [rows[0].srcId, rows[0].dstId].sort();
    expect(pair).toEqual([gpt3.id, transformer.id].sort());
  });

  it("인바운드: 남의 references가 내 s2Id를 가리키면 엣지가 생긴다", async () => {
    const db = await createTestDb();
    const [transformer] = await db.insert(papers).values({ title: "Transformer", s2Id: "s2-tr" }).returning();
    const [bert] = await db.insert(papers).values({ title: "BERT" }).returning();
    await db.insert(paperReferences).values({ paperId: bert.id, citedS2Id: "s2-tr", intent: "background" });
    await rebuildEdgesForPaper(db, transformer.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
    expect(rows[0].weight).toBe(1); // background
  });

  it("같은 쌍의 여러 인용 중 가장 강한 intent 가중치를 취한다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", s2Id: "s2-a", arxivId: "2001.00001" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await db.insert(paperReferences).values([
      { paperId: b.id, citedS2Id: "s2-a", intent: "background" },
      { paperId: b.id, citedArxivId: "2001.00001", intent: "methodology" },
    ]);
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
    expect(rows[0].weight).toBe(3);
  });

  it("DB에 없는 참고문헌은 엣지를 만들지 않는다 (자기루프 포함)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", s2Id: "s2-a", arxivId: "2001.00001" }).returning();
    await db.insert(paperReferences).values([
      { paperId: a.id, citedArxivId: "9999.99999" }, // DB 밖
      { paperId: a.id, citedS2Id: "s2-a" }, // 자기 자신 (데이터 오염 방어)
    ]);
    await rebuildEdgesForPaper(db, a.id);
    expect(await db.select().from(edges).where(eq(edges.type, "citation"))).toHaveLength(0);
  });

  it("양끝 어느 쪽을 나중에 rebuild해도 엣지가 정확히 하나 보존된다 (순서 무관 수렴)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", s2Id: "s2-a" }).returning();
    const [b] = await db.insert(papers).values({ title: "B", s2Id: "s2-b" }).returning();
    await db.insert(paperReferences).values({ paperId: a.id, citedS2Id: "s2-b", intent: "methodology" });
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
