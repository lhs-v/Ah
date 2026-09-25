/**
 * 여정 §6.3 흡수 알림 [닫기] — POST /api/papers/[id]/events/ack { eventId }.
 * acknowledged_at 한 칸을 채운다. 남의 논문 이벤트를 닫을 수 없다(경로의 논문 id와 대조 → 404).
 * 알림 닫기는 **멱등**이다(같은 버튼을 두 번 눌러도 ok) — 카드 처리 API의 409 규약과 다른 성격이다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, paperEvents } from "@/db/schema";
import { ackPaperEvent } from "@/app/api/papers/[id]/events/ack/logic";

async function seed() {
  const db = await createTestDb();
  const [paper] = await db.insert(papers).values({ title: "논문 A" }).returning();
  const [other] = await db.insert(papers).values({ title: "논문 B" }).returning();
  const [ev] = await db
    .insert(paperEvents)
    .values({
      paperId: paper.id, kind: "absorbed_duplicate",
      title: "이미 있는 논문이라 흡수했습니다 — 논문 A",
      detail: { uploadedAt: new Date().toISOString(), via: "arxiv_id" },
    })
    .returning();
  return { db, paper, other, ev };
}

describe("ackPaperEvent", () => {
  it("그 논문의 이벤트면 acknowledged_at을 채운다", async () => {
    const { db, paper, ev } = await seed();
    expect(await ackPaperEvent(db, paper.id, ev.id)).toEqual({ ok: true });
    const [after] = await db.select().from(paperEvents).where(eq(paperEvents.id, ev.id));
    expect(after.acknowledgedAt).not.toBeNull();
  });

  it("두 번 눌러도 ok(멱등 — 알림 닫기는 409로 막을 이유가 없다)", async () => {
    const { db, paper, ev } = await seed();
    await ackPaperEvent(db, paper.id, ev.id);
    expect(await ackPaperEvent(db, paper.id, ev.id)).toEqual({ ok: true });
  });

  it("다른 논문 경로로 닫으려 하면 404 — 이벤트도 그대로", async () => {
    const { db, other, ev } = await seed();
    const result = await ackPaperEvent(db, other.id, ev.id);
    expect(result).toEqual({ ok: false, status: 404, error: "not_found", message: "이벤트 없음" }); // 오류 계약 단일화(감사 B6)
    const [after] = await db.select().from(paperEvents).where(eq(paperEvents.id, ev.id));
    expect(after.acknowledgedAt).toBeNull();
  });

  it("없는 eventId → 404", async () => {
    const { db, paper } = await seed();
    const result = await ackPaperEvent(db, paper.id, "00000000-0000-0000-0000-000000000000");
    expect(result).toEqual({ ok: false, status: 404, error: "not_found", message: "이벤트 없음" });
    expect(await ackPaperEvent(db, "not-a-uuid", "00000000-0000-0000-0000-000000000000"))
      .toEqual({ ok: false, status: 404, error: "not_found", message: "이벤트 없음" });
  });

  it("eventId가 uuid 형식이 아니면 400(쿼리 전에 거른다)", async () => {
    const { db, paper } = await seed();
    expect(await ackPaperEvent(db, paper.id, "nope")).toEqual({
      ok: false, status: 400, error: "eventId는 uuid 형식이어야 합니다",
    });
    expect((await ackPaperEvent(db, paper.id, undefined) as { ok: false; status: number }).status).toBe(400);
  });
});
