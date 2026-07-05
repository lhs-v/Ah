import { asc, eq } from "drizzle-orm";
import { highlights } from "@/db/schema";
import type { Db } from "@/db/client";
import { sortHighlights } from "./sort";

export async function listHighlights(db: Db, paperId: string) {
  // createdAt 선정렬은 page/y/x가 전부 같을 때의 안정적 타이브레이커 (JS sort는 stable)
  const rows = await db
    .select()
    .from(highlights)
    .where(eq(highlights.paperId, paperId))
    .orderBy(asc(highlights.createdAt));
  return sortHighlights(rows);
}

export async function createHighlight(
  db: Db,
  input: { paperId: string; page: number; position: Record<string, unknown>; selectedText: string; comment?: string },
) {
  const [row] = await db
    .insert(highlights)
    .values({
      paperId: input.paperId,
      page: input.page,
      position: input.position,
      selectedText: input.selectedText,
      comment: input.comment ?? null,
    })
    .returning();
  return row;
}

export async function updateHighlightComment(db: Db, id: string, comment: string | null) {
  const [row] = await db.update(highlights).set({ comment }).where(eq(highlights.id, id)).returning();
  return row ?? null;
}

export async function deleteHighlight(db: Db, id: string): Promise<boolean> {
  const rows = await db.delete(highlights).where(eq(highlights.id, id)).returning({ id: highlights.id });
  return rows.length > 0;
}
