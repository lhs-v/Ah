import { eq, ne } from "drizzle-orm";
import { embeddings } from "@/db/schema";
import type { Db } from "@/db/client";
import { cosineSimilarity } from "./model";

export async function upsertEmbedding(
  db: Db,
  paperId: string,
  model: string,
  vector: number[],
): Promise<void> {
  await db
    .insert(embeddings)
    .values({ paperId, model, vector })
    .onConflictDoUpdate({ target: embeddings.paperId, set: { model, vector, createdAt: new Date() } });
}

export async function getEmbedding(db: Db, paperId: string): Promise<number[] | null> {
  const [row] = await db.select().from(embeddings).where(eq(embeddings.paperId, paperId));
  return row?.vector ?? null;
}

export type Similar = { paperId: string; score: number };

/** paperId와 코사인 유사도가 높은 다른 논문 top-k. 소규모용 브루트포스(JS). */
export async function topKSimilar(db: Db, paperId: string, k: number): Promise<Similar[]> {
  const self = await getEmbedding(db, paperId);
  if (!self) return [];
  const others = await db.select().from(embeddings).where(ne(embeddings.paperId, paperId));
  return others
    .map((o) => ({ paperId: o.paperId, score: cosineSimilarity(self, o.vector) }))
    .sort((x, y) => y.score - x.score)
    .slice(0, k);
}
