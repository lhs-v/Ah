/**
 * POST /api/authors/[id]/refresh — 프로필 갱신 요청(저자 스펙 §7 · §11 (15)). 버튼 = 플래그
 * (profile_refresh_requested_at) + runNowRequested true. 검증: uuid → 존재 → identity_checked_at NOT NULL
 * (아니면 409 "최초 검증 대기"). 응답 warning은 정책 verifyLimitPerRun 0일 때만.
 * queue-state-route 문법 동형 — 라우트가 아니라 logic(requestProfileRefresh·cancelProfileRefresh)을 PGlite로.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, noteRunPolicy } from "@/db/schema";
import { updatePolicy } from "@/notes/policy-store";
import { AMBIGUOUS_BLOCKED_ERROR, requestProfileRefresh, cancelProfileRefresh } from "@/app/api/authors/[id]/refresh/logic";
import { VERIFY_BUDGET_ZERO_WARNING } from "@/app/api/authors/[id]/author-identity";

const NIL = "00000000-0000-0000-0000-000000000000";
const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

async function seedAuthor(db: TestDb, opts: { checked?: boolean; attempts?: number; verdict?: "confirmed" | "ambiguous" } = {}) {
  const [a] = await db.insert(authors).values({
    name: "Ilya Sutskever", slug: "ilya-sutskever", s2AuthorId: "1701686",
    identityCheckedAt: opts.checked === false ? null : at(1),
    identityVerdict: opts.verdict ?? null,
    verifyAttempts: opts.attempts ?? 0,
  }).returning();
  return a;
}

async function authorRow(db: TestDb, id: string) {
  const [row] = await db.select().from(authors).where(eq(authors.id, id));
  return row;
}

async function policyRow(db: TestDb) {
  const [row] = await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default"));
  return row;
}

describe("requestProfileRefresh — 버튼 = 플래그 + runNowRequested", () => {
  it("uuid 형식이 아니면 400 — DB에 묻기 전에 끊는다", async () => {
    const db = await createTestDb();
    const r = await requestProfileRefresh(db, "abc");
    expect(r).toEqual({ ok: false, status: 400, error: "id는 uuid 형식이어야 합니다" });
  });

  it("없는 저자는 404", async () => {
    const db = await createTestDb();
    const r = await requestProfileRefresh(db, NIL);
    expect(r).toEqual({ ok: false, status: 404, error: "해당 저자가 없습니다" });
  });

  it("identity_checked_at이 null이면 409 '최초 검증 대기' — 플래그·정책 모두 무쓰기", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, { checked: false });
    const r = await requestProfileRefresh(db, a.id);
    expect(r.ok).toBe(false);
    expect((r as { ok: false; status: number; error: string }).status).toBe(409);
    expect((r as { ok: false; error: string }).error).toContain("최초 검증 대기");
    expect((await authorRow(db, a.id)).profileRefreshRequestedAt).toBeNull();
    // 정책 행은 생기지도 않는다(updatePolicy는 행을 만든다 — 호출되지 않았다는 증거).
    expect(await policyRow(db)).toBeUndefined();
  });

  it("🔴 identity_verdict ambiguous면 409 — 정체성 미확정 저자는 갱신 경로가 닫힌다(무쓰기·정책 무접촉)", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, { verdict: "ambiguous" }); // 마커는 섰다(최초 검증은 끝났다)
    const r = await requestProfileRefresh(db, a.id);
    expect(r).toEqual({ ok: false, status: 409, error: AMBIGUOUS_BLOCKED_ERROR });
    expect((await authorRow(db, a.id)).profileRefreshRequestedAt).toBeNull();
    expect(await policyRow(db)).toBeUndefined(); // 정책 행조차 생기지 않는다
  });

  it("정상: requested_at 세팅·verify_attempts 0 리셋·runNowRequested true·예산 0이면 warning", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, { attempts: 3 }); // 3회 실패 뒤 버튼 = 리셋(스펙 §4.7)
    const r = await requestProfileRefresh(db, a.id);
    expect(r).toEqual({ ok: true, policyVerifyLimit: 0, warning: VERIFY_BUDGET_ZERO_WARNING });
    const row = await authorRow(db, a.id);
    expect(row.profileRefreshRequestedAt).toBeInstanceOf(Date);
    expect(row.verifyAttempts).toBe(0);
    expect(row.identityCheckedAt).toEqual(at(1)); // 마커 유지 — 갱신은 최초 버킷과 무관
    expect((await policyRow(db)).runNowRequested).toBe(true);
  });

  it("예산 ≥ 1이면 warning 키 자체가 없다 — policyVerifyLimit에 현재 예산이 실린다", async () => {
    const db = await createTestDb();
    await updatePolicy(db, { verifyLimitPerRun: 5 });
    const a = await seedAuthor(db);
    const r = await requestProfileRefresh(db, a.id);
    expect(r).toEqual({ ok: true, policyVerifyLimit: 5 });
    expect("warning" in r).toBe(false);
  });

  it("두 번 눌러도 멱등 — requested_at은 최신 시각으로 갱신될 뿐 오류가 아니다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    expect((await requestProfileRefresh(db, a.id)).ok).toBe(true);
    expect((await requestProfileRefresh(db, a.id)).ok).toBe(true);
    expect((await authorRow(db, a.id)).profileRefreshRequestedAt).toBeInstanceOf(Date);
  });
});

describe("cancelProfileRefresh — 페이지 상태기 requested의 '요청 취소'(스펙 §7)", () => {
  it("requested_at을 null로 내린다 · 정책(runNowRequested)은 건드리지 않는다(false는 러너 몫)", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    await requestProfileRefresh(db, a.id);
    const r = await cancelProfileRefresh(db, a.id);
    expect(r).toEqual({ ok: true });
    expect((await authorRow(db, a.id)).profileRefreshRequestedAt).toBeNull();
    expect((await policyRow(db)).runNowRequested).toBe(true); // 웹은 false로 못 내린다
  });

  it("uuid 아님 400 · 없는 저자 404", async () => {
    const db = await createTestDb();
    expect((await cancelProfileRefresh(db, "x")).ok).toBe(false);
    const r = await cancelProfileRefresh(db, NIL);
    expect(r).toEqual({ ok: false, status: 404, error: "해당 저자가 없습니다" });
  });
});
