import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import {
  listHighlights, createHighlight, updateHighlightComment, deleteHighlight,
} from "@/highlights/service";

async function seedPaper(db: Awaited<ReturnType<typeof createTestDb>>) {
  const [paper] = await db.insert(papers).values({}).returning();
  return paper;
}

describe("highlights service", () => {
  it("생성하고 문서 순으로 나열한다", async () => {
    const db = await createTestDb();
    const paper = await seedPaper(db);
    await createHighlight(db, { paperId: paper.id, page: 1, position: { a: 1 }, selectedText: "첫째" });
    await createHighlight(db, { paperId: paper.id, page: 2, position: { b: 2 }, selectedText: "둘째", comment: "메모" });
    const list = await listHighlights(db, paper.id);
    expect(list.map((h) => h.selectedText)).toEqual(["첫째", "둘째"]);
    expect(list[1].comment).toBe("메모");
  });

  it("코멘트를 수정하고 수정된 행을 돌려준다", async () => {
    const db = await createTestDb();
    const paper = await seedPaper(db);
    const created = await createHighlight(db, { paperId: paper.id, page: 1, position: {}, selectedText: "x" });
    const updated = await updateHighlightComment(db, created.id, "새 코멘트");
    expect(updated?.comment).toBe("새 코멘트");
    expect(await updateHighlightComment(db, randomUUID(), "없음")).toBeNull();
  });

  it("삭제하면 true, 없는 id면 false", async () => {
    const db = await createTestDb();
    const paper = await seedPaper(db);
    const created = await createHighlight(db, { paperId: paper.id, page: 1, position: {}, selectedText: "x" });
    expect(await deleteHighlight(db, created.id)).toBe(true);
    expect(await deleteHighlight(db, created.id)).toBe(false);
    expect(await listHighlights(db, paper.id)).toHaveLength(0);
  });

  it("나열은 생성순이 아니라 문서 배치순이다", async () => {
    const db = await createTestDb();
    const paper = await seedPaper(db);
    await createHighlight(db, {
      paperId: paper.id, page: 2, selectedText: "나중페이지",
      position: { boundingRect: { x1: 0, y1: 10, x2: 10, y2: 20, width: 800, height: 1100, pageNumber: 2 } },
    });
    await createHighlight(db, {
      paperId: paper.id, page: 1, selectedText: "앞페이지",
      position: { boundingRect: { x1: 0, y1: 10, x2: 10, y2: 20, width: 800, height: 1100, pageNumber: 1 } },
    });
    const list = await listHighlights(db, paper.id);
    expect(list.map((h) => h.selectedText)).toEqual(["앞페이지", "나중페이지"]);
  });
});
