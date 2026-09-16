/**
 * POST /api/authors/[id]/reverify — 정체성 재검증 요청(저자 스펙 §5.3). identity_checked_at null ·
 * verify_attempts 0 + runNowRequested true. 최초 버킷(§4.2 ③)은 profile_snapshot을 요구하므로 스냅샷이
 * null이면 다음 재수확 뒤 선정된다 — API는 그 조건을 검사하지 않는다(페이지 문구 "재수확 대기"의 몫).
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, noteRunPolicy } from "@/db/schema";
import { updatePolicy } from "@/notes/policy-store";
import { requestReverify } from "@/app/api/authors/[id]/reverify/logic";
import { VERIFY_BUDGET_ZERO_WARNING } from "@/app/api/authors/[id]/author-identity";

const NIL = "00000000-0000-0000-0000-000000000000";
const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

async function seedAuthor(db: TestDb) {
  const [a] = await db.insert(authors).values({
    name: "Naman Goyal", slug: "naman-goyal", s2AuthorId: "39589154",
    identityVerdict: "reverted", identityCheckedAt: at(2), verifyAttempts: 3,
    profileRefreshRequestedAt: at(3),
  }).returning();
  return a;
}

describe("requestReverify — 마커 내리기 + runNowRequested", () => {
  it("uuid 아님 400 · 없는 저자 404", async () => {
    const db = await createTestDb();
    expect((await requestReverify(db, "x")).ok).toBe(false);
    expect(await requestReverify(db, NIL)).toEqual({ ok: false, status: 404, error: "해당 저자가 없습니다" });
  });

  it("identity_checked_at null · verify_attempts 0 · runNowRequested true · 예산 0 warning — verdict·플래그는 불변", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    const r = await requestReverify(db, a.id);
    expect(r).toEqual({ ok: true, policyVerifyLimit: 0, warning: VERIFY_BUDGET_ZERO_WARNING });
    const [row] = await db.select().from(authors).where(eq(authors.id, a.id));
    expect(row.identityCheckedAt).toBeNull();
    expect(row.verifyAttempts).toBe(0);
    expect(row.identityVerdict).toBe("reverted"); // 판정은 러너 initial 회차가 다시 쓴다
    expect(row.profileRefreshRequestedAt).toEqual(at(3)); // 갱신 플래그는 별개(최초 뒤 갱신 버킷이 집는다)
    const [policy] = await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default"));
    expect(policy.runNowRequested).toBe(true);
  });

  it("예산 ≥ 1이면 warning 없음", async () => {
    const db = await createTestDb();
    await updatePolicy(db, { verifyLimitPerRun: 5 });
    const a = await seedAuthor(db);
    expect(await requestReverify(db, a.id)).toEqual({ ok: true, policyVerifyLimit: 5 });
  });
});
