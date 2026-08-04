import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, citations, edges, embeddings } from "@/db/schema";
import { rebuildEdgesForPaper, orderedPair } from "@/graph/edges";
import { upsertEmbedding } from "@/embeddings/store";

describe("orderedPair", () => {
  it("두 id를 문자열 순으로 정렬한다", () => {
    expect(orderedPair("b", "a")).toEqual(["a", "b"]);
    expect(orderedPair("a", "b")).toEqual(["a", "b"]);
  });
});

describe("citation 캐시 폐지(07-18 단일 원천화) — rebuildEdgesForPaper는 citation 행을 만들지 않는다", () => {
  // W1-E22: edges.type enum에서 "citation"이 제거돼 잔존 재현 케이스는 타입상 불가능해졌다(불변식이 스키마로 승격).
  it("auto citations가 있어도 edges는 semantic만 (지도·계보는 citations 직읽기)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "GPT-3", publicationDate: "2020-05" }).returning();
    const [b] = await db.insert(papers).values({ title: "Transformer", publicationDate: "2017-06" }).returning();
    await db.insert(citations).values({
      citingId: a.id, citedId: b.id, tier: "load", grade: 2, origin: "local", status: "auto", signals: {},
    });
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges);
    expect(rows.every((r) => r.type === "semantic")).toBe(true);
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

// (구 "rebuildEdgesForPaper — wiki 공동참조" 4케이스는 08-04 제거 — wikiCorefEdges 삭제와 함께 소멸.
//  위키 행이 있어도 엣지가 늘지 않는다는 반대 방향 보증은 tests/graph/wiki-freeze.test.ts가 든다.)
