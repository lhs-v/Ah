import { and, count, eq, or } from "drizzle-orm";
import { papers, highlights, citations, wikiPages } from "@/db/schema";
import type { Db } from "@/db/client";
import { deletePaper } from "@/corpus/delete-paper";

export type DeleteRouteResult =
  | { ok: true }
  | { ok: false; status: 404; error: string };

/** DELETE 라우트 로직 — corpus deletePaper 위임. 없는 논문은 404. */
export async function deletePaperRouteLogic(db: Db, id: string): Promise<DeleteRouteResult> {
  const result = await deletePaper(db, id);
  if (!result.ok) return { ok: false, status: 404, error: "논문을 찾을 수 없습니다" };
  return { ok: true };
}

export type DeletePreview = {
  title: string | null;
  highlights: number;
  citations: number;
  wikiPages: number;
} | null;

/** 삭제 전 미리보기 — 무엇이 함께 사라지는지 count(안심용). 논문 없으면 null. */
export async function deletePreview(db: Db, id: string): Promise<DeletePreview> {
  const [paper] = await db.select({ title: papers.title }).from(papers).where(eq(papers.id, id));
  if (!paper) return null;
  const [hl] = await db.select({ n: count() }).from(highlights).where(eq(highlights.paperId, id));
  const [cit] = await db.select({ n: count() }).from(citations).where(or(eq(citations.citingId, id), eq(citations.citedId, id)));
  const [wp] = await db.select({ n: count() }).from(wikiPages).where(and(eq(wikiPages.paperId, id)));
  return {
    title: paper.title,
    highlights: Number(hl?.n ?? 0),
    citations: Number(cit?.n ?? 0),
    wikiPages: Number(wp?.n ?? 0),
  };
}
