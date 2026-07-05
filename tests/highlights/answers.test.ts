import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { createHighlight, saveAnswer, listAnswersByPaper, deleteAnswer } from "@/highlights/service";

async function seed(db: Awaited<ReturnType<typeof createTestDb>>) {
  const [paper] = await db.insert(papers).values({}).returning();
  const hl = await createHighlight(db, { paperId: paper.id, page: 1, position: {}, selectedText: "x" });
  return { paper, hl };
}

describe("highlight answers", () => {
  it("답변을 저장하고 논문 단위로 나열한다", async () => {
    const db = await createTestDb();
    const { paper, hl } = await seed(db);
    await saveAnswer(db, { highlightId: hl.id, question: "왜?", answer: "이유", provider: "ollama", model: "m" });
    const list = await listAnswersByPaper(db, paper.id);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ highlightId: hl.id, question: "왜?", answer: "이유" });
  });

  it("하이라이트 삭제 시 답변도 cascade 삭제된다", async () => {
    const db = await createTestDb();
    const { paper, hl } = await seed(db);
    await saveAnswer(db, { highlightId: hl.id, question: "q", answer: "a", provider: "p", model: "m" });
    const { deleteHighlight } = await import("@/highlights/service");
    await deleteHighlight(db, hl.id);
    expect(await listAnswersByPaper(db, paper.id)).toHaveLength(0);
  });

  it("답변 삭제는 true/false를 돌려준다", async () => {
    const db = await createTestDb();
    const { hl } = await seed(db);
    const saved = await saveAnswer(db, { highlightId: hl.id, question: "q", answer: "a", provider: "p", model: "m" });
    expect(await deleteAnswer(db, saved.id)).toBe(true);
    expect(await deleteAnswer(db, randomUUID())).toBe(false);
  });
});
