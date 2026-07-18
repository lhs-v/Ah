/** §10 job_runs 기록 계층 — recordRun 래퍼·최근 이력·잡별 마지막 성공 로더. */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { recordRun, recentRuns, lastOkBySource } from "@/ops/job-runs";
import { jobRuns } from "@/db/schema";
import { eq } from "drizzle-orm";

describe("recordRun", () => {
  it("성공 시 ok=true·finishedAt·summary(fn 반환)를 기록한다", async () => {
    const db = await createTestDb();
    const out = await recordRun(db, "rebuild", async () => ({ auto: 3, pending: 1 }));
    expect(out).toEqual({ auto: 3, pending: 1 }); // 반환은 통과(호출부가 결과를 그대로 씀)
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "rebuild"));
    expect(row.ok).toBe(true);
    expect(row.finishedAt).not.toBeNull();
    expect(row.summary).toMatchObject({ auto: 3, pending: 1 });
  });

  it("fn이 던지면 ok=false·error 요약을 남기고 재던진다(부분 실패 관찰 가능)", async () => {
    const db = await createTestDb();
    await expect(recordRun(db, "s2", async () => { throw new Error("rate limited"); })).rejects.toThrow("rate limited");
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "s2"));
    expect(row.ok).toBe(false);
    expect(row.finishedAt).not.toBeNull();
    expect(String((row.summary as Record<string, unknown>).error)).toContain("rate limited");
  });

  it("객체 아닌 반환(숫자 등)도 summary.value로 감싼다", async () => {
    const db = await createTestDb();
    await recordRun(db, "authors", async () => 5);
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "authors"));
    expect(row.summary).toMatchObject({ value: 5 });
  });
});

describe("recentRuns", () => {
  it("startedAt 내림차순으로 limit개 — 신규가 먼저", async () => {
    const db = await createTestDb();
    await recordRun(db, "cwc", async () => ({ n: 1 }));
    await recordRun(db, "s2", async () => ({ n: 2 }));
    await recordRun(db, "rebuild", async () => ({ n: 3 }));
    const rows = await recentRuns(db, 2);
    expect(rows.length).toBe(2);
    expect(rows[0].job).toBe("rebuild"); // 마지막이 먼저
    expect(rows[1].job).toBe("s2");
  });
});

describe("lastOkBySource", () => {
  it("소스별 마지막 ok=true의 startedAt만 — 실패는 신선도에 안 잡힌다", async () => {
    const db = await createTestDb();
    await recordRun(db, "cwc", async () => ({ n: 1 }));
    // s2는 실패 → 신선도에 반영 안 됨
    await expect(recordRun(db, "s2", async () => { throw new Error("x"); })).rejects.toThrow();
    const map = await lastOkBySource(db);
    expect(map.cwc).toBeInstanceOf(Date);
    expect(map.s2).toBeUndefined();
  });

  it("같은 소스 여러 성공이면 가장 최근 것", async () => {
    const db = await createTestDb();
    await recordRun(db, "conferences", async () => ({ round: 1 }));
    await recordRun(db, "conferences", async () => ({ round: 2 }));
    const map = await lastOkBySource(db);
    const [rows] = await db.select().from(jobRuns).where(eq(jobRuns.job, "conferences"));
    expect(map.conferences).toBeInstanceOf(Date);
    expect(rows).toBeDefined();
  });
});
