/**
 * 주 태스크 승계(리뷰 1 #2) — 순수 규칙 + 해제 트랜잭션의 실제 승계.
 *
 * 왜 필요한가: 주 태스크가 자동으로 정해지므로 그 자동 링크를 [빼기]로 되돌리면 primary가 0행인
 * 논문이 생긴다. 그 논문은 지도 Area를 잃고 화면 어디에도 "왜 빈칸인가"가 안 나온다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, tasks, paperTasks } from "@/db/schema";
import { pickSuccessorPrimary } from "@/notes/primary-successor";
import { applySuggestionBatch } from "@/notes/suggestion-batch";

describe("pickSuccessorPrimary — 순수 규칙", () => {
  it("source 순위 cwc > manual > note_auto", () => {
    const rows = [
      { taskId: "t3", source: "note_auto" },
      { taskId: "t2", source: "manual" },
      { taskId: "t1", source: "cwc" },
    ];
    expect(pickSuccessorPrimary(rows)?.taskId).toBe("t1");
    expect(pickSuccessorPrimary(rows.filter((r) => r.source !== "cwc"))?.taskId).toBe("t2");
    expect(pickSuccessorPrimary([rows[0]])?.taskId).toBe("t3");
  });

  it("동순위는 taskId 오름차순 — 결정론만 보장한다(paper_tasks에 created_at이 없다)", () => {
    const rows = [
      { taskId: "bbb", source: "note_auto" },
      { taskId: "aaa", source: "note_auto" },
    ];
    expect(pickSuccessorPrimary(rows)?.taskId).toBe("aaa");
    expect(pickSuccessorPrimary([...rows].reverse())?.taskId).toBe("aaa"); // 입력 순서 무관
  });

  it("모르는 source는 맨 뒤 · 빈 목록은 null(없는 primary를 만들어 주지 않는다)", () => {
    expect(pickSuccessorPrimary([{ taskId: "t1", source: "mystery" }, { taskId: "t2", source: "note_auto" }])?.taskId)
      .toBe("t2");
    expect(pickSuccessorPrimary([])).toBeNull();
  });
});

describe("applySuggestionBatch — 자동 primary를 빼면 남은 링크가 잇는다", () => {
  const body = (paperId: string, entityId: string) => ({
    paperId, approve: [], reject: [], unlink: [{ kind: "task" as const, entityId }], withSiblings: false,
  });

  it("primary였던 자동 링크를 빼면 남은 cwc 링크가 primary가 된다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [auto] = await db.insert(tasks).values({ name: "Auto", slug: "auto" }).returning();
    const [kept] = await db.insert(tasks).values({ name: "Kept", slug: "kept" }).returning();
    await db.insert(paperTasks).values([
      { paperId: p.id, taskId: auto.id, isPrimary: true, source: "note_auto" },
      { paperId: p.id, taskId: kept.id, isPrimary: false, source: "cwc" },
    ]);

    const res = await applySuggestionBatch(db, body(p.id, auto.id));
    expect(res.ok && res.unlinked).toBe(1);
    const rows = await db.select().from(paperTasks).where(eq(paperTasks.paperId, p.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].taskId).toBe(kept.id);
    expect(rows[0].isPrimary).toBe(true);
  });

  it("primary가 아닌 링크를 빼면 기존 배치는 그대로다(승계가 자리를 흔들지 않는다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [auto] = await db.insert(tasks).values({ name: "Auto", slug: "auto" }).returning();
    const [prim] = await db.insert(tasks).values({ name: "Prim", slug: "prim" }).returning();
    await db.insert(paperTasks).values([
      { paperId: p.id, taskId: auto.id, isPrimary: false, source: "note_auto" },
      { paperId: p.id, taskId: prim.id, isPrimary: true, source: "manual" },
    ]);

    await applySuggestionBatch(db, body(p.id, auto.id));
    const rows = await db.select().from(paperTasks).where(eq(paperTasks.paperId, p.id));
    expect(rows.filter((r) => r.isPrimary).map((r) => r.taskId)).toEqual([prim.id]);
  });

  it("마지막 링크를 빼면 primary는 없다(없는 것을 지어내지 않는다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [only] = await db.insert(tasks).values({ name: "Only", slug: "only" }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: only.id, isPrimary: true, source: "note_auto" });

    await applySuggestionBatch(db, body(p.id, only.id));
    expect(await db.select().from(paperTasks).where(eq(paperTasks.paperId, p.id))).toHaveLength(0);
  });
});
