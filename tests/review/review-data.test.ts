import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, highlights, highlightAnswers } from "@/db/schema";
import { loadReviewFeed } from "@/review/review-data";
import type { Db } from "@/db/client";

/** 하이라이트 2(그중 메모 1)·AI 답변 1을 심는다. 두 번째 논문은 paperId 필터의 대조군. */
async function seed() {
  const db = await createTestDb();
  const [paper] = await db.insert(papers).values({ title: "Attention Is All You Need", status: "ready" }).returning();
  const [other] = await db.insert(papers).values({ title: "다른 논문", status: "ready" }).returning();

  const [older] = await db
    .insert(highlights)
    .values({
      paperId: paper.id,
      page: 3,
      position: {},
      selectedText: "self-attention layers",
      color: "green",
      comment: "여기가 핵심 — 왜 RNN보다 빠른가",
      createdAt: new Date("2026-09-01T00:00:00.000Z"),
    })
    .returning();
  const [newer] = await db
    .insert(highlights)
    .values({
      paperId: paper.id,
      page: 7,
      position: {},
      selectedText: "positional encoding",
      color: "yellow",
      createdAt: new Date("2026-09-05T00:00:00.000Z"),
    })
    .returning();
  await db.insert(highlights).values({
    paperId: other.id,
    page: 1,
    position: {},
    selectedText: "무관한 문장",
    createdAt: new Date("2026-09-09T00:00:00.000Z"),
  });

  await db.insert(highlightAnswers).values({
    highlightId: older.id,
    question: "[해설]",
    answer: "각 토큰이 다른 모든 토큰을 직접 참조한다.",
    provider: "anthropic",
    model: "test-model",
    createdAt: new Date("2026-09-02T00:00:00.000Z"),
  });

  return { db: db as unknown as Db, paper, other, older, newer };
}

describe("loadReviewFeed", () => {
  it("최신 하이라이트부터 딥링크 재료와 메모·AI 답변을 함께 돌려준다", async () => {
    const { db, paper, older, newer } = await seed();

    const items = await loadReviewFeed(db, { paperId: paper.id });

    expect(items.map((row) => row.id)).toEqual([newer.id, older.id]);
    // 원문 딥링크(/papers/{paperId}#hl-{id})를 만들 재료 — 제목·페이지까지 조인돼 있어야 한다.
    expect(items[0]).toMatchObject({
      paperId: paper.id,
      paperTitle: "Attention Is All You Need",
      page: 7,
      color: "yellow",
      comment: null,
    });
    expect(items[0].answers).toEqual([]);
    // 메모는 하이라이트의 comment, AI 답변은 별도 테이블에서 묶여 온다.
    expect(items[1].comment).toBe("여기가 핵심 — 왜 RNN보다 빠른가");
    expect(items[1].answers.map((row) => ({ question: row.question, provider: row.provider }))).toEqual([
      { question: "[해설]", provider: "anthropic" },
    ]);
  });

  it("paperId 없이 부르면 전체 논문의 하이라이트를 최신순으로 모은다", async () => {
    const { db, paper, other } = await seed();

    const items = await loadReviewFeed(db, {});

    expect(items.map((row) => row.paperId)).toEqual([other.id, paper.id, paper.id]);
    expect(items[0].paperTitle).toBe("다른 논문");
  });
});
