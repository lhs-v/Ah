// F-2 — note_run_policy 단일 행 저장소 통합 테스트(PGlite). 순수 판단(run-policy.ts)과 분리된 DB I/O.
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { noteRunPolicy } from "@/db/schema";
import { eq } from "drizzle-orm";
import { loadOrInitPolicy, consumeRunNow, updatePolicy, pausePolicy, resumePolicy } from "@/notes/policy-store";
import { notifyNoteRunner } from "@/notes/notify";
import { DEFAULT_POLICY } from "@/notes/run-policy";

describe("policy-store", () => {
  it("loadOrInitPolicy — 행이 없으면 DEFAULT_POLICY로 upsert 후 반환(최초 실행 자동 초기화)", async () => {
    const db = await createTestDb();
    const policy = await loadOrInitPolicy(db);
    expect(policy.enabled).toBe(DEFAULT_POLICY.enabled);
    expect(policy.limitPerRun).toBe(DEFAULT_POLICY.limitPerRun);
    // 마이그레이션의 컬럼 default가 DEFAULT_POLICY와 같은 값(0 = 끔)이어야 한다 — 여기서 갈리면
    // 기존 싱글턴 1행이 코드가 모르는 값으로 채워져 Pass D가 예고 없이 돈다.
    expect(policy.enrichLimitPerRun).toBe(0);
    expect(policy.windowStartHour).toBe(DEFAULT_POLICY.windowStartHour);
    expect(policy.windowEndHour).toBe(DEFAULT_POLICY.windowEndHour);
    expect(policy.model).toBeNull();
    expect(policy.effort).toBeNull(); // 마이그레이션 후에도 CLI 기본 — 도입 전 동작 유지
    expect(policy.runNowRequested).toBe(false);

    const rows = await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default"));
    expect(rows.length).toBe(1); // DB에 실제로 싱글턴 행이 생겼다
  });

  it("loadOrInitPolicy — 이미 있는 행은 그대로 반환(재초기화 없음)", async () => {
    const db = await createTestDb();
    await db.insert(noteRunPolicy).values({ limitPerRun: 7, enabled: false });
    const policy = await loadOrInitPolicy(db);
    expect(policy.limitPerRun).toBe(7);
    expect(policy.enabled).toBe(false);
  });

  it("consumeRunNow — runNowRequested를 false로 내린다(1회성 소비)", async () => {
    const db = await createTestDb();
    await db.insert(noteRunPolicy).values({ runNowRequested: true });
    await consumeRunNow(db);
    const [row] = await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default"));
    expect(row.runNowRequested).toBe(false);
  });

  it("updatePolicy — 지정한 필드만 부분 갱신하고 나머지는 보존", async () => {
    const db = await createTestDb();
    await db.insert(noteRunPolicy).values({ limitPerRun: 10, windowStartHour: 0, windowEndHour: 8 });
    const updated = await updatePolicy(db, { limitPerRun: 20 });
    expect(updated.limitPerRun).toBe(20);
    expect(updated.windowStartHour).toBe(0); // 손대지 않은 필드 보존
    expect(updated.windowEndHour).toBe(8);
  });

  it("updatePolicy — 행이 아직 없어도 자동 생성 후 반영", async () => {
    const db = await createTestDb();
    const updated = await updatePolicy(db, { enabled: false });
    expect(updated.enabled).toBe(false);
    expect(updated.limitPerRun).toBe(DEFAULT_POLICY.limitPerRun); // 나머지는 DEFAULT_POLICY
    expect(updated.effort).toBeNull();
  });

  it("updatePolicy — effort를 왕복 저장하고, 되돌릴 때 null도 받는다", async () => {
    const db = await createTestDb();
    const set = await updatePolicy(db, { effort: "high" });
    expect(set.effort).toBe("high");
    const cleared = await updatePolicy(db, { effort: null });
    expect(cleared.effort).toBeNull();
  });

  it("updatePolicy — enrichLimitPerRun을 왕복 저장하고 0으로 되돌릴 수 있다(끄기 경로)", async () => {
    const db = await createTestDb();
    const set = await updatePolicy(db, { enrichLimitPerRun: 5 });
    expect(set.enrichLimitPerRun).toBe(5);
    expect(set.limitPerRun).toBe(DEFAULT_POLICY.limitPerRun); // 논문 예산은 안 건드린다(별개 숫자)
    const off = await updatePolicy(db, { enrichLimitPerRun: 0 });
    expect(off.enrichLimitPerRun).toBe(0);
  });

  // V 큐(검증 라인)의 예산도 같은 관례 — 마이그레이션 0044의 컬럼 default가 DEFAULT_POLICY와 같은
  // 값(0 = 끔)이어야 한다. 갈리면 기존 싱글턴 1행이 코드가 모르는 값으로 채워져 검증 배치가 예고 없이 돈다.
  it("verifyLimitPerRun 기본 0 — 정책 초기화·왕복에 실린다", async () => {
    const db = await createTestDb();
    const policy = await loadOrInitPolicy(db);
    expect(policy.verifyLimitPerRun).toBe(0);
    const set = await updatePolicy(db, { verifyLimitPerRun: 50 });
    expect(set.verifyLimitPerRun).toBe(50);
    expect(set.enrichLimitPerRun).toBe(0); // 개념 예산은 안 건드린다(별개 숫자)
    const off = await updatePolicy(db, { verifyLimitPerRun: 0 });
    expect(off.verifyLimitPerRun).toBe(0);
  });

  it("updatePolicy — effort를 안 건드리는 갱신은 기존 effort를 보존", async () => {
    const db = await createTestDb();
    await updatePolicy(db, { effort: "max" });
    const updated = await updatePolicy(db, { limitPerRun: 3 });
    expect(updated.limitPerRun).toBe(3);
    expect(updated.effort).toBe("max");
  });
});

/**
 * 한도 일시정지·재개(§8.3·§8.4) — 정책 3컬럼이 **저장 폼과 다른 길**로만 움직인다는 것이 계약이다.
 * (`PolicyPatch`에 섞여 있으면 사람이 회당 편수를 고치는 김에 일시정지가 조용히 풀린다.)
 *
 * NOTIFY: `resumePolicy`는 3컬럼을 내린 뒤 러너를 깨운다. PGlite가 `pg_notify`를 그대로 지원하는
 * 것을 실측했으므로(2026-09-19: `select pg_notify('note_runner','resume')` → 1행) **목 없이**
 * 실제 경로를 탄다 — 듣는 쪽(LISTEN)은 T9 데몬이라 여기서는 "던지지 않는다"까지가 검사 범위다.
 */
describe("policy-store/pausePolicy · resumePolicy", () => {
  it("pausePolicy — 사유·시각·재설정 예정을 세운다(다른 정책 값은 그대로)", async () => {
    const db = await createTestDb();
    await db.insert(noteRunPolicy).values({ limitPerRun: 7 });
    const resetAt = new Date("2026-09-20T03:00:00Z");
    const paused = await pausePolicy(db, "limit:claude", resetAt);
    expect(paused.pausedReason).toBe("limit:claude");
    expect(paused.pausedAt).toBeInstanceOf(Date);
    expect(paused.resetAt).toEqual(resetAt);
    expect(paused.limitPerRun).toBe(7); // 손대지 않은 값 보존
  });

  it("pausePolicy — resetAt은 모르면 null 그대로(지어내지 않는다 — D10)", async () => {
    const db = await createTestDb();
    const paused = await pausePolicy(db, "limit:codex", null);
    expect(paused.resetAt).toBeNull();
    expect(paused.pausedReason).toBe("limit:codex");
  });

  it("pausePolicy — 행이 아직 없어도 자동 생성 후 반영(러너 첫 회차가 한도일 수 있다)", async () => {
    const db = await createTestDb();
    const paused = await pausePolicy(db, "limit:claude", null);
    expect(paused.pausedReason).toBe("limit:claude");
    expect(paused.limitPerRun).toBe(DEFAULT_POLICY.limitPerRun);
  });

  it("resumePolicy — 3컬럼을 전부 null로 내리고 NOTIFY까지 간다(던지지 않는다)", async () => {
    const db = await createTestDb();
    await pausePolicy(db, "limit:claude", new Date("2026-09-20T03:00:00Z"));
    const resumed = await resumePolicy(db);
    expect(resumed.pausedReason).toBeNull();
    expect(resumed.pausedAt).toBeNull();
    expect(resumed.resetAt).toBeNull();
    const [row] = await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default"));
    expect(row.pausedReason).toBeNull();
  });

  it("resumePolicy — 일시정지 중이 아니어도 안전(멱등 · 버튼 두 번 눌러도 같다)", async () => {
    const db = await createTestDb();
    const resumed = await resumePolicy(db);
    expect(resumed.pausedReason).toBeNull();
  });

  it("updatePolicy는 일시정지 3컬럼을 건드리지 못한다 — 저장 폼이 한도를 지우면 안 된다(§8.4)", async () => {
    const db = await createTestDb();
    await pausePolicy(db, "limit:claude", null);
    const updated = await updatePolicy(db, { limitPerRun: 20 });
    expect(updated.limitPerRun).toBe(20);
    expect(updated.pausedReason).toBe("limit:claude"); // 살아 있다
  });
});

describe("notify/notifyNoteRunner", () => {
  it("pg_notify로 채널·페이로드를 보낸다(PGlite에서도 그대로 — 목 없이 실 경로)", async () => {
    const db = await createTestDb();
    await expect(notifyNoteRunner(db, "resume")).resolves.toBeUndefined();
    await expect(notifyNoteRunner(db, "paper_ready:00000000-0000-4000-8000-000000000001")).resolves.toBeUndefined();
  });
});
