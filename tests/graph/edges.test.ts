import { describe, it, expect } from "vitest";
import { eq, and } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, paperReception, edges, embeddings, wikiPages, wikiLinks } from "@/db/schema";
import { rebuildEdgesForPaper, orderedPair } from "@/graph/edges";
import { upsertEmbedding } from "@/embeddings/store";

describe("orderedPair", () => {
  it("두 id를 문자열 순으로 정렬한다", () => {
    expect(orderedPair("b", "a")).toEqual(["a", "b"]);
    expect(orderedPair("a", "b")).toEqual(["a", "b"]);
  });
});

describe("rebuildEdgesForPaper — citation", () => {
  it("reception의 citing_s2_id가 업로드된 논문과 매칭되면 citation 엣지를 만든다", async () => {
    const db = await createTestDb();
    const [target] = await db.insert(papers).values({ title: "Target", s2Id: "s2-target" }).returning();
    const [citing] = await db.insert(papers).values({ title: "Citing", s2Id: "s2-citing" }).returning();
    await db.insert(paperReception).values({
      paperId: target.id,
      source: "s2_context",
      text: "We use Target [1].",
      intent: "methodology",
      citingS2Id: "s2-citing",
    });
    await rebuildEdgesForPaper(db, target.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
    const [a, b] = [target.id, citing.id].sort();
    expect(rows[0].srcId).toBe(a);
    expect(rows[0].dstId).toBe(b);
  });

  it("citing_arxiv_id로도 매칭한다", async () => {
    const db = await createTestDb();
    const [target] = await db.insert(papers).values({ title: "Target", s2Id: "s2-t" }).returning();
    const [citing] = await db.insert(papers).values({ title: "Citing", arxivId: "2001.00001" }).returning();
    await db.insert(paperReception).values({
      paperId: target.id,
      source: "s2_context",
      text: "c",
      citingArxivId: "2001.00001",
    });
    await rebuildEdgesForPaper(db, target.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
  });

  it("intent가 methodology면 가중치가 3 이상이다", async () => {
    const db = await createTestDb();
    const [target] = await db.insert(papers).values({ title: "T", s2Id: "s2-t" }).returning();
    const [m] = await db.insert(papers).values({ title: "M", s2Id: "s2-m" }).returning();
    await db.insert(paperReception).values([
      { paperId: target.id, source: "s2_context", text: "x", intent: "methodology", citingS2Id: "s2-m" },
    ]);
    await rebuildEdgesForPaper(db, target.id);
    const [methEdge] = await db.select().from(edges).where(and(eq(edges.type, "citation")));
    expect(methEdge.weight).toBeGreaterThanOrEqual(3);
  });

  it("매칭되는 업로드 논문이 없으면 citation 엣지 없음 (미업로드 인용은 무시)", async () => {
    const db = await createTestDb();
    const [target] = await db.insert(papers).values({ title: "T", s2Id: "s2-t" }).returning();
    await db.insert(paperReception).values({
      paperId: target.id, source: "s2_context", text: "x", citingS2Id: "s2-unknown",
    });
    await rebuildEdgesForPaper(db, target.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(0);
  });

  it("자기 자신은 매칭에서 제외 (자기루프 방지)", async () => {
    const db = await createTestDb();
    const [target] = await db.insert(papers).values({ title: "T", s2Id: "s2-self" }).returning();
    await db.insert(paperReception).values({
      paperId: target.id, source: "s2_context", text: "x", citingS2Id: "s2-self",
    });
    await rebuildEdgesForPaper(db, target.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(0);
  });

  it("재실행해도 엣지가 중복되지 않는다 (전량 교체)", async () => {
    const db = await createTestDb();
    const [target] = await db.insert(papers).values({ title: "T", s2Id: "s2-t" }).returning();
    const [citing] = await db.insert(papers).values({ title: "C", s2Id: "s2-c" }).returning();
    await db.insert(paperReception).values({
      paperId: target.id, source: "s2_context", text: "x", intent: "background", citingS2Id: "s2-c",
    });
    await rebuildEdgesForPaper(db, target.id);
    await rebuildEdgesForPaper(db, target.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
  });

  it("citing 논문을 나중에 rebuild해도 기존 citation 엣지가 보존된다 (업로드 순서 무관 수렴)", async () => {
    const db = await createTestDb();
    const [target] = await db.insert(papers).values({ title: "T", s2Id: "s2-t" }).returning();
    const [citing] = await db.insert(papers).values({ title: "C", s2Id: "s2-c" }).returning();
    // target을 citing이 인용 — 이 정보는 target의 reception에 있다
    await db.insert(paperReception).values({
      paperId: target.id, source: "s2_context", text: "x", intent: "methodology", citingS2Id: "s2-c",
    });
    await rebuildEdgesForPaper(db, target.id); // T-C 생성
    await rebuildEdgesForPaper(db, citing.id); // citing 관점 rebuild — T-C를 지우면 안 됨
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
  });

  it("P가 인용한 논문(아웃바운드)도 엣지가 된다", async () => {
    const db = await createTestDb();
    const [older] = await db.insert(papers).values({ title: "Older", s2Id: "s2-old" }).returning();
    const [newer] = await db.insert(papers).values({ title: "Newer", s2Id: "s2-new" }).returning();
    // newer가 older를 인용 — older의 reception에 newer(citingS2Id=s2-new)가 기록됨
    await db.insert(paperReception).values({
      paperId: older.id, source: "s2_context", text: "x", intent: "methodology", citingS2Id: "s2-new",
    });
    // newer를 rebuild하면, older의 reception을 훑어 newer가 인용한 관계(아웃바운드)를 찾아 엣지 생성
    await rebuildEdgesForPaper(db, newer.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
    const [a, b] = [older.id, newer.id].sort();
    expect(rows[0].srcId).toBe(a);
    expect(rows[0].dstId).toBe(b);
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
