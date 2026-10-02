/**
 * POST/DELETE /api/institutions/[id]/refresh — 기관 프로필 갱신 요청(기관 스펙 §6 표 1행).
 * 저자 refresh(tests/api/author-refresh.test.ts) 동형: 버튼 = 플래그(profile_refresh_requested_at) +
 * 잡 수동 요청(verify.institution) + attempts 0. 409 둘: 흡수된 기관(merged_into_id not null — select 버킷 2·3이
 * 아예 제외한다) · 최초 프로필 대기(profile_checked_at null ∧ attempts 여유 — refresh 가드 UPDATE 술어가
 * `profile_refresh_requested_at is not null`이라 세워 봐야 initial 버킷이 먼저 집는다).
 * 세 번째 갈래(checked null ∧ attempts 소진)는 409가 아니라 **리셋 탈출구**다 — attempts 0 + 수동 요청만,
 * 플래그는 세우지 않는다(initial 버킷이 재선정한다).
 * 순서는 **흡수 먼저**(D8) — 흡수된 기관은 profile_checked_at을 세울 길 자체가 없어 "최초 대기"가 오도한다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { institutions, jobPolicy } from "@/db/schema";
import { pauseProvider } from "@/jobs/policy";
import { requestInstitutionRefresh, cancelInstitutionRefresh } from "@/app/api/institutions/[id]/refresh/logic";
import { MERGED_BLOCKED_ERROR, PROFILE_PENDING_ERROR, PROVIDER_PAUSED_WARNING } from "@/app/api/institutions/institution-api";

const NIL = "00000000-0000-0000-0000-000000000000";
const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

async function seedInst(db: TestDb, v: { slug?: string; checked?: Date | null; attempts?: number; mergedIntoId?: string | null } = {}) {
  const [i] = await db.insert(institutions).values({
    slug: v.slug ?? "google-deepmind", name: "Google DeepMind",
    profileCheckedAt: v.checked === undefined ? at(1) : v.checked,
    verifyAttempts: v.attempts ?? 0, mergedIntoId: v.mergedIntoId ?? null,
  }).returning();
  return i;
}
const instRow = async (db: TestDb, id: string) => (await db.select().from(institutions).where(eq(institutions.id, id)))[0];
const manualRow = async (db: TestDb) => (await db.select().from(jobPolicy).where(eq(jobPolicy.jobId, "verify.institution")))[0];

describe("requestInstitutionRefresh — 버튼 = 플래그 + 잡 수동 요청", () => {
  it("uuid 형식이 아니면 404 — DB에 묻기 전에 끊는다", async () => {
    const db = await createTestDb();
    expect(await requestInstitutionRefresh(db, "abc")).toEqual({ ok: false, status: 404, error: "not_found" }); // 경로 id 형식 오류 = 404(감사 A74 판정 — 전엔 400)
  });

  it("없는 기관은 404 — ENTITY_NOT_FOUND.institution", async () => {
    const db = await createTestDb();
    expect(await requestInstitutionRefresh(db, NIL)).toEqual({ ok: false, status: 404, error: "not_found", message: "해당 기관이 없습니다" });
  });

  it("흡수된 기관은 409 — profile_checked_at이 서 있어도 닫힌다(무쓰기·정책 무접촉)", async () => {
    const db = await createTestDb();
    const parent = await seedInst(db, { slug: "alphabet" });
    const merged = await seedInst(db, { slug: "deepmind-old", mergedIntoId: parent.id });
    expect(await requestInstitutionRefresh(db, merged.id)).toEqual({ ok: false, status: 409, error: MERGED_BLOCKED_ERROR });
    expect((await instRow(db, merged.id)).profileRefreshRequestedAt).toBeNull();
    expect(await manualRow(db)).toBeUndefined(); // requestJobRun은 행을 만든다 — 안 불렸다는 증거
  });

  it("흡수 ∧ 최초 대기가 겹치면 '흡수' 문구가 이긴다 — 순서 핀(D8)", async () => {
    const db = await createTestDb();
    const parent = await seedInst(db, { slug: "alphabet" });
    const merged = await seedInst(db, { slug: "dm-old", checked: null, mergedIntoId: parent.id });
    expect((await requestInstitutionRefresh(db, merged.id) as { error: string }).error).toBe(MERGED_BLOCKED_ERROR);
  });

  it("profile_checked_at이 null이고 attempts가 남았으면 409 '최초 프로필 대기' — 플래그·정책 모두 무쓰기", async () => {
    const db = await createTestDb();
    const i = await seedInst(db, { checked: null, attempts: 2 });
    expect(await requestInstitutionRefresh(db, i.id)).toEqual({ ok: false, status: 409, error: PROFILE_PENDING_ERROR });
    expect((await instRow(db, i.id)).profileRefreshRequestedAt).toBeNull();
    expect((await instRow(db, i.id)).verifyAttempts).toBe(2); // 대기 중엔 카운터도 안 건드린다
    expect(await manualRow(db)).toBeUndefined();
  });

  // 최초 프로필이 상한까지 실패하면 initial 버킷 술어(attempts<3)가 영영 안 집는다 — 버튼이 유일한 탈출구다(§5.6).
  it("checked null ∧ attempts 소진이면 409 대신 리셋 — attempts 0·수동 요청·플래그는 세우지 않는다", async () => {
    const db = await createTestDb();
    const i = await seedInst(db, { checked: null, attempts: 3 });
    expect(await requestInstitutionRefresh(db, i.id)).toEqual({ ok: true });
    const row = await instRow(db, i.id);
    expect(row.verifyAttempts).toBe(0);
    expect(row.profileCheckedAt).toBeNull();
    // 플래그를 세우면 refresh 버킷(checked NOT NULL)엔 안 잡히면서 화면만 "요청됨"이 된다 — 재선정은 initial의 몫.
    expect(row.profileRefreshRequestedAt).toBeNull();
    expect((await manualRow(db)).manualRequestedAt).toBeInstanceOf(Date);
  });

  it("정상: requested_at 세팅·verify_attempts 0 리셋·수동 요청·공급자 정상이면 warning 없음", async () => {
    const db = await createTestDb();
    const i = await seedInst(db, { attempts: 3 }); // 3회 실패 뒤 버튼 = 리셋(§5.6)
    expect(await requestInstitutionRefresh(db, i.id)).toEqual({ ok: true });
    const row = await instRow(db, i.id);
    expect(row.profileRefreshRequestedAt).toBeInstanceOf(Date);
    expect(row.verifyAttempts).toBe(0);
    expect(row.profileCheckedAt).toEqual(at(1)); // 마커 유지 — 갱신은 최초 버킷과 무관
    expect((await manualRow(db)).manualRequestedAt).toBeInstanceOf(Date);
  });

  it("받을 공급자가 없으면(둘 다 한도 정지) warning · 두 번 눌러도 멱등", async () => {
    const db = await createTestDb();
    const until = new Date(Date.now() + 3_600_000);
    await pauseProvider(db, "claude", until);
    await pauseProvider(db, "codex", until);
    const i = await seedInst(db);
    expect(await requestInstitutionRefresh(db, i.id)).toEqual({ ok: true, warning: PROVIDER_PAUSED_WARNING });
    expect((await requestInstitutionRefresh(db, i.id)).ok).toBe(true);
  });
});

describe("cancelInstitutionRefresh — 상태기 requested의 '요청 취소'", () => {
  it("requested_at만 null로 · 수동 요청 표지는 안 건드린다(지우는 것은 데몬 몫)", async () => {
    const db = await createTestDb();
    const i = await seedInst(db);
    await requestInstitutionRefresh(db, i.id);
    expect(await cancelInstitutionRefresh(db, i.id)).toEqual({ ok: true });
    expect((await instRow(db, i.id)).profileRefreshRequestedAt).toBeNull();
    expect((await manualRow(db)).manualRequestedAt).toBeInstanceOf(Date);
  });

  it("uuid 아님 400 · 없는 기관 404 · 흡수 기관도 취소는 열려 있다(플래그 내리기는 해롭지 않다)", async () => {
    const db = await createTestDb();
    expect((await cancelInstitutionRefresh(db, "x")).ok).toBe(false);
    expect(await cancelInstitutionRefresh(db, NIL)).toEqual({ ok: false, status: 404, error: "not_found", message: "해당 기관이 없습니다" });
    const p = await seedInst(db, { slug: "alphabet" });
    const m = await seedInst(db, { slug: "dm-old", mergedIntoId: p.id });
    expect(await cancelInstitutionRefresh(db, m.id)).toEqual({ ok: true });
  });
});
