import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { upsertEmbedding, getEmbedding, topKSimilar } from "@/embeddings/store";

describe("upsertEmbedding / getEmbedding", () => {
  it("임베딩을 저장하고 다시 읽는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    await upsertEmbedding(db, p.id, "mxbai-embed-large", [0.1, 0.2, 0.3]);
    const got = await getEmbedding(db, p.id);
    expect(got).toEqual([0.1, 0.2, 0.3]);
  });

  it("재저장하면 덮어쓴다 (중복 없음)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    await upsertEmbedding(db, p.id, "m", [1, 0]);
    await upsertEmbedding(db, p.id, "m", [0, 1]);
    expect(await getEmbedding(db, p.id)).toEqual([0, 1]);
  });

  it("없으면 null", async () => {
    const db = await createTestDb();
    const { randomUUID } = await import("node:crypto");
    expect(await getEmbedding(db, randomUUID())).toBeNull();
  });
});

describe("topKSimilar", () => {
  it("자기 자신을 제외하고 유사도 내림차순 top-k를 반환한다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    const [c] = await db.insert(papers).values({ title: "C" }).returning();
    await upsertEmbedding(db, a.id, "m", [1, 0, 0]);
    await upsertEmbedding(db, b.id, "m", [0.9, 0.1, 0]); // a와 가까움
    await upsertEmbedding(db, c.id, "m", [0, 0, 1]); // a와 멂
    const result = await topKSimilar(db, a.id, 5);
    expect(result.map((r) => r.paperId)).toEqual([b.id, c.id]);
    expect(result[0].score).toBeGreaterThan(result[1].score);
    expect(result.find((r) => r.paperId === a.id)).toBeUndefined();
  });

  it("임베딩이 없는 논문이면 빈 배열", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    expect(await topKSimilar(db, a.id, 5)).toEqual([]);
  });

  it("k로 개수를 제한한다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    await upsertEmbedding(db, a.id, "m", [1, 0]);
    for (let i = 0; i < 5; i++) {
      const [p] = await db.insert(papers).values({ title: `P${i}` }).returning();
      await upsertEmbedding(db, p.id, "m", [1, i * 0.1]);
    }
    expect(await topKSimilar(db, a.id, 3)).toHaveLength(3);
  });
});
