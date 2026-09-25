import { embeddings } from "@/db/schema";
import type { Db } from "@/db/client";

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

// (구 getEmbedding·topKSimilar·Similar(브루트포스 top-k 유사 논문)는 09-25 감사 B1에서 제거 — 프로덕션 호출 0,
//  테스트만 붙잡고 있었다. 이웃 계산은 src/graph/edges.ts가 직접 한다.)
