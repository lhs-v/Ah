/**
 * TDD: F-1 §6.6 — POST /api/papers/[id]/map-status {status} 3상태 자유 전환.
 *   pending_entry→active는 ready 미검사(사용자 의지 존중 — 카드가 경고만).
 *   로직을 분리한 mapStatusRouteLogic(db, id, status)로 테스트.
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { eq } from "drizzle-orm";
import { mapStatusRouteLogic } from "@/app/api/papers/[id]/map-status/logic";

describe("mapStatusRouteLogic — 3상태 자유 전환", () => {
  it("pending_entry → active (ready 미검사)", async () => {
    const db = await createTestDb();
    // 준비 미완(pdf·본문 없음)이어도 입장 허용 — 사용자 의지.
    const [p] = await db.insert(papers).values({ status: "processing", title: "P", mapStatus: "pending_entry" }).returning();
    const r = await mapStatusRouteLogic(db, p.id, "active");
    expect(r.ok).toBe(true);
    const [row] = await db.select({ mapStatus: papers.mapStatus }).from(papers).where(eq(papers.id, p.id));
    expect(row.mapStatus).toBe("active");
  });

  it("active → shelved", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ status: "ready", title: "P", mapStatus: "active" }).returning();
    const r = await mapStatusRouteLogic(db, p.id, "shelved");
    expect(r.ok).toBe(true);
    const [row] = await db.select({ mapStatus: papers.mapStatus }).from(papers).where(eq(papers.id, p.id));
    expect(row.mapStatus).toBe("shelved");
  });

  it("shelved → active (복원)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ status: "ready", title: "P", mapStatus: "shelved" }).returning();
    const r = await mapStatusRouteLogic(db, p.id, "active");
    expect(r.ok).toBe(true);
    const [row] = await db.select({ mapStatus: papers.mapStatus }).from(papers).where(eq(papers.id, p.id));
    expect(row.mapStatus).toBe("active");
  });

  it("잘못된 status 값 → {ok:false, status:400}", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ status: "ready", title: "P", mapStatus: "active" }).returning();
    const r = await mapStatusRouteLogic(db, p.id, "bogus" as never);
    expect(r.ok).toBe(false);
    expect((r as { ok: false; status: number }).status).toBe(400);
  });

  it("존재하지 않는 논문 → {ok:false, status:404}", async () => {
    const db = await createTestDb();
    const r = await mapStatusRouteLogic(db, "00000000-0000-0000-0000-000000000000", "active");
    expect(r).toEqual({ ok: false, status: 404, error: "not_found", message: "논문 없음" }); // 오류 계약(감사 B6) — 화면 문구는 api-error-text가 message로
  });
});
