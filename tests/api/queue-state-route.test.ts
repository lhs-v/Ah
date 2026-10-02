/**
 * TDD: G-2c §4 — PATCH /api/papers/[id]/queue-state {state} 읽기 큐 상태 전환.
 *   state: 'pinned'(주력) | 'later'(나중에) | null(해제=자동). map-status route 문법 동형 —
 *   로직을 분리한 queueStateRouteLogic(db, id, state)로 테스트.
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { eq } from "drizzle-orm";
import { queueStateRouteLogic } from "@/app/api/papers/[id]/queue-state/logic";

describe("queueStateRouteLogic — 읽기 큐 상태 전환", () => {
  it("null → pinned (주력 고정)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ status: "ready", title: "P" }).returning();
    const r = await queueStateRouteLogic(db, p.id, "pinned");
    expect(r.ok).toBe(true);
    const [row] = await db.select({ queueState: papers.queueState }).from(papers).where(eq(papers.id, p.id));
    expect(row.queueState).toBe("pinned");
  });

  it("pinned → later (나중에 보내기)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ status: "ready", title: "P", queueState: "pinned" }).returning();
    const r = await queueStateRouteLogic(db, p.id, "later");
    expect(r.ok).toBe(true);
    const [row] = await db.select({ queueState: papers.queueState }).from(papers).where(eq(papers.id, p.id));
    expect(row.queueState).toBe("later");
  });

  it("pinned → null (해제=자동)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ status: "ready", title: "P", queueState: "pinned" }).returning();
    const r = await queueStateRouteLogic(db, p.id, null);
    expect(r.ok).toBe(true);
    const [row] = await db.select({ queueState: papers.queueState }).from(papers).where(eq(papers.id, p.id));
    expect(row.queueState).toBeNull();
  });

  it("잘못된 state 값 → {ok:false, status:400}", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ status: "ready", title: "P" }).returning();
    const r = await queueStateRouteLogic(db, p.id, "bogus" as never);
    expect(r.ok).toBe(false);
    expect((r as { ok: false; status: number }).status).toBe(400);
  });

  it("존재하지 않는 논문 → {ok:false, status:404}", async () => {
    const db = await createTestDb();
    const r = await queueStateRouteLogic(db, "00000000-0000-0000-0000-000000000000", "pinned");
    expect(r).toEqual({ ok: false, status: 404, error: "not_found", message: "논문 없음" }); // 오류 계약(감사 B6) — 화면 문구는 api-error-text가 message로
  });
});
