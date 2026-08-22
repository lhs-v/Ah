// F-2 — note_run_policy 단일 행 저장소 통합 테스트(PGlite). 순수 판단(run-policy.ts)과 분리된 DB I/O.
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { noteRunPolicy } from "@/db/schema";
import { eq } from "drizzle-orm";
import { loadOrInitPolicy, consumeRunNow, updatePolicy } from "@/notes/policy-store";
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
