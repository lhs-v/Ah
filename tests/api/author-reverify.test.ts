/**
 * POST /api/authors/[id]/reverify — 정체성 재검증 요청(저자 스펙 §5.3). identity_checked_at null ·
 * verify_attempts 0 + 잡 수동 요청(verify.author). 최초 버킷(§4.2 ③)은 profile_snapshot을 요구하므로 스냅샷이
 * null이면 다음 재수확 뒤 선정된다 — API는 그 조건을 검사하지 않는다(페이지 문구 "재수확 대기"의 몫).
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, jobPolicy } from "@/db/schema";
import { pauseProvider } from "@/jobs/policy";
import { requestReverify } from "@/app/api/authors/[id]/reverify/logic";
import { PROVIDER_PAUSED_WARNING } from "@/app/api/authors/[id]/author-identity";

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

describe("requestReverify — 마커 내리기 + 잡 수동 요청", () => {
  it("uuid 아님 404 not_found(경로 id 형식 오류) · 없는 저자 404", async () => {
    const db = await createTestDb();
    expect(await requestReverify(db, "x")).toEqual({ ok: false, status: 404, error: "not_found" }); // 경로 id 형식 오류 = 404(감사 A74)
    expect(await requestReverify(db, NIL)).toEqual({ ok: false, status: 404, error: "not_found", message: "해당 저자가 없습니다" });
  });

  it("identity_checked_at null · verify_attempts 0 · 갱신 플래그 해제 · 수동 요청 표지 — verdict는 불변", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    const r = await requestReverify(db, a.id);
    expect(r).toEqual({ ok: true });
    const [row] = await db.select().from(authors).where(eq(authors.id, a.id));
    expect(row.identityCheckedAt).toBeNull();
    expect(row.verifyAttempts).toBe(0);
    expect(row.identityVerdict).toBe("reverted"); // 판정은 러너 initial 회차가 다시 쓴다
    // 재검증은 대기 중인 갱신 요청을 **대체**한다: 남겨 두면 최초 회차가 ambiguous로 판정한 뒤에도 플래그가
    // 살아남아 갱신 버킷으로 샌다(§5.1 신원 미확정은 갱신하지 않는다). 필요하면 판정 뒤 다시 누른다.
    expect(row.profileRefreshRequestedAt).toBeNull();
    const [job] = await db.select().from(jobPolicy).where(eq(jobPolicy.jobId, "verify.author"));
    expect(job.manualRequestedAt).toBeInstanceOf(Date);
  });

  it("받을 공급자가 없으면(둘 다 한도 정지) warning — 폴백이 살아 있으면 없다", async () => {
    const db = await createTestDb();
    const until = new Date(Date.now() + 3_600_000);
    await pauseProvider(db, "claude", until);
    const a = await seedAuthor(db);
    expect(await requestReverify(db, a.id)).toEqual({ ok: true }); // codex가 받는다(fallback 기본 true)
    await pauseProvider(db, "codex", until);
    expect(await requestReverify(db, a.id)).toEqual({ ok: true, warning: PROVIDER_PAUSED_WARNING });
  });
});
