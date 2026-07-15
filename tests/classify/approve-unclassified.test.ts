/**
 * TDD: Fix 1 — candidateTaskId 실존 검증
 * approveUnclassifiedPaper(db, inboxId, candidateTaskId) — classify/my-areas.ts
 * 위조 uuid candidateTaskId → 400 상당 에러("태스크 없음"), 인박스 pending 유지.
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, tasks, classifyInbox, paperTasks } from "@/db/schema";
import { eq } from "drizzle-orm";
import { approveUnclassifiedPaper } from "@/classify/my-areas";

describe("approveUnclassifiedPaper — candidateTaskId 실존 검증", () => {
  it("위조 uuid candidateTaskId → {ok:false, error:'태스크 없음'} 반환, 인박스 pending 유지", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ title: "Test Paper" }).returning();
    const FAKE_TASK_ID = "00000000-0000-0000-0000-000000000000";
    const [row] = await db
      .insert(classifyInbox)
      .values({
        kind: "unclassified_paper",
        payload: { paperId: paper.id, title: "Test Paper", candidateTaskId: FAKE_TASK_ID },
        status: "pending",
      })
      .returning();

    const result = await approveUnclassifiedPaper(db, row.id, FAKE_TASK_ID);

    expect(result.ok).toBe(false);
    expect((result as { ok: false; error: string }).error).toBe("태스크 없음");

    // 인박스 행이 여전히 pending 이어야 한다
    const [inbox] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, row.id));
    expect(inbox.status).toBe("pending");

    // paperTasks에 행이 생기면 안 된다
    const pt = await db.select().from(paperTasks).where(eq(paperTasks.paperId, paper.id));
    expect(pt).toHaveLength(0);
  });

  it("실존 taskId → {ok:true}, paperTasks 삽입, 인박스 approved", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ title: "Test Paper 2" }).returning();
    const [task] = await db
      .insert(tasks)
      .values({ cwcId: "t-real-1", name: "language modeling", slug: "language-modeling", level: 0 })
      .returning();
    const [row] = await db
      .insert(classifyInbox)
      .values({
        kind: "unclassified_paper",
        payload: { paperId: paper.id, title: "Test Paper 2", candidateTaskId: task.id },
        status: "pending",
      })
      .returning();

    const result = await approveUnclassifiedPaper(db, row.id, task.id);

    expect(result.ok).toBe(true);

    // paperTasks 삽입 확인
    const pt = await db.select().from(paperTasks).where(eq(paperTasks.paperId, paper.id));
    expect(pt).toHaveLength(1);
    expect(pt[0].taskId).toBe(task.id);

    // 인박스 approved 확인
    const [inbox] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, row.id));
    expect(inbox.status).toBe("approved");
  });

  it("candidateTaskId 없이 호출하면 {ok:true} + paperTasks 미삽입 (기존 동작 유지)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ title: "Test Paper 3" }).returning();
    const [row] = await db
      .insert(classifyInbox)
      .values({
        kind: "unclassified_paper",
        payload: { paperId: paper.id, title: "Test Paper 3" },
        status: "pending",
      })
      .returning();

    const result = await approveUnclassifiedPaper(db, row.id, null);

    expect(result.ok).toBe(true);

    const pt = await db.select().from(paperTasks).where(eq(paperTasks.paperId, paper.id));
    expect(pt).toHaveLength(0);

    const [inbox] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, row.id));
    expect(inbox.status).toBe("approved");
  });
});
