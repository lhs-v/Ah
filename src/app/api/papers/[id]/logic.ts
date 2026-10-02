import { count, eq, or } from "drizzle-orm";
import { papers, highlights, citations } from "@/db/schema";
import type { Db } from "@/db/client";
import { deletePaper } from "@/corpus/delete-paper";

export type DeleteRouteResult =
  | { ok: true }
  | { ok: false; status: 404; error: "not_found"; message: string }; // 404 = { error: "not_found", message }(감사 B6)

/** DELETE 라우트 로직 — corpus deletePaper 위임. 없는 논문은 404. */
export async function deletePaperRouteLogic(db: Db, id: string): Promise<DeleteRouteResult> {
  const result = await deletePaper(db, id);
  if (!result.ok) return { ok: false, status: 404, error: "not_found", message: "논문 없음" };
  return { ok: true };
}

// 동결 wiki_pages(0행)는 세지 않는다 — 빈 테이블을 읽는 경로를 남기지 않는다(schema.ts 주석 참조).
// 삭제 자체는 delete-paper.ts가 여전히 지운다(데이터가 있으면 지워야 하므로).
export type DeletePreview = {
  title: string | null;
  highlights: number;
  citations: number;
} | null;

/** 삭제 전 미리보기 — 무엇이 함께 사라지는지 count(안심용). 논문 없으면 null. */
export async function deletePreview(db: Db, id: string): Promise<DeletePreview> {
  const [paper] = await db.select({ title: papers.title }).from(papers).where(eq(papers.id, id));
  if (!paper) return null;
  const [hl] = await db.select({ n: count() }).from(highlights).where(eq(highlights.paperId, id));
  const [cit] = await db.select({ n: count() }).from(citations).where(or(eq(citations.citingId, id), eq(citations.citedId, id)));
  return {
    title: paper.title,
    highlights: Number(hl?.n ?? 0),
    citations: Number(cit?.n ?? 0),
  };
}
