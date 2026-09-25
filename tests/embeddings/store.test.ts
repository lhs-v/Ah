import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { embeddings, papers } from "@/db/schema";
import { upsertEmbedding } from "@/embeddings/store";

async function vectorOf(db: TestDb, paperId: string): Promise<number[] | null> {
  const [row] = await db.select().from(embeddings).where(eq(embeddings.paperId, paperId));
  return row?.vector ?? null;
}

describe("upsertEmbedding", () => {
  it("임베딩을 저장한다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    await upsertEmbedding(db, p.id, "mxbai-embed-large", [0.1, 0.2, 0.3]);
    expect(await vectorOf(db, p.id)).toEqual([0.1, 0.2, 0.3]);
  });

  it("재저장하면 덮어쓴다 (중복 없음)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    await upsertEmbedding(db, p.id, "m", [1, 0]);
    await upsertEmbedding(db, p.id, "m", [0, 1]);
    expect(await vectorOf(db, p.id)).toEqual([0, 1]);
    expect(await db.select().from(embeddings)).toHaveLength(1);
  });
});
