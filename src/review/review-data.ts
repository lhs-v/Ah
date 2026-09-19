import { desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { highlightAnswers, highlights, papers } from "@/db/schema";
import { sortReviewItems, type ReviewAnswer, type ReviewItem } from "./review-feed";

export async function loadReviewFeed(db: Db, options: { paperId?: string | null; limit?: number } = {}): Promise<ReviewItem[]> {
  const limit = Math.max(1, Math.min(options.limit ?? 48, 100));
  const highlightRows = await db
    .select({
      id: highlights.id,
      paperId: highlights.paperId,
      paperTitle: papers.title,
      selectedText: highlights.selectedText,
      page: highlights.page,
      color: highlights.color,
      comment: highlights.comment,
      createdAt: highlights.createdAt,
    })
    .from(highlights)
    .innerJoin(papers, eq(papers.id, highlights.paperId))
    .where(options.paperId ? eq(highlights.paperId, options.paperId) : undefined)
    .orderBy(desc(highlights.createdAt), desc(highlights.id))
    .limit(limit);

  if (highlightRows.length === 0) return [];

  const answerRows = await db
    .select({
      id: highlightAnswers.id,
      highlightId: highlightAnswers.highlightId,
      question: highlightAnswers.question,
      answer: highlightAnswers.answer,
      provider: highlightAnswers.provider,
      model: highlightAnswers.model,
      createdAt: highlightAnswers.createdAt,
    })
    .from(highlightAnswers)
    .where(inArray(highlightAnswers.highlightId, highlightRows.map((row) => row.id)))
    .orderBy(desc(highlightAnswers.createdAt), desc(highlightAnswers.id));

  const answersOf = new Map<string, ReviewAnswer[]>();
  for (const answer of answerRows) {
    const list = answersOf.get(answer.highlightId) ?? [];
    list.push({
      id: answer.id,
      question: answer.question,
      answer: answer.answer,
      provider: answer.provider,
      model: answer.model,
      createdAt: answer.createdAt,
    });
    answersOf.set(answer.highlightId, list);
  }

  return sortReviewItems(
    highlightRows.map((row) => ({
      id: row.id,
      paperId: row.paperId,
      paperTitle: row.paperTitle ?? "(제목 인식 중)",
      selectedText: row.selectedText,
      page: row.page,
      color: row.color,
      comment: row.comment,
      answers: answersOf.get(row.id) ?? [],
      createdAt: row.createdAt,
    })),
  );
}
