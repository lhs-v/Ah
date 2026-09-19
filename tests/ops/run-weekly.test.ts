/** §10 runWeekly — 부분 실패 판정(weeklyAllOk) + weekly job_run 기록. */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { runWeekly, weeklyAllOk } from "@/ops/run-weekly";
import { weeklyRunning, type WeeklySteps } from "@/ops/weekly-handler";
import { jobRuns } from "@/db/schema";
import { eq } from "drizzle-orm";
import { afterEach } from "vitest";

afterEach(() => weeklyRunning.reset());

function okSteps(): WeeklySteps {
  return {
    cwc: async () => ({ updated: 0 }),
    github: async () => ({ done: 0 }),
    conferences: async () => ({ scanned: [] }),
    s2: async () => ({ updated: 0 }),
    authors: async () => 0,
    rebuild: async () => ({ auto: 0, pending: 0 }),
    judge: async () => ({ candidates: 0 }),
  };
}

describe("weeklyAllOk", () => {
  it("모든 스텝에 error 키가 없으면 true", () => {
    expect(weeklyAllOk({ cwc: { updated: 0 }, s2: { updated: 1 } })).toBe(true);
  });
  it("한 스텝이라도 error 키가 있으면 false", () => {
    expect(weeklyAllOk({ cwc: { updated: 0 }, s2: { error: "rate" } })).toBe(false);
  });
});

describe("runWeekly", () => {
  it("성공 시 weekly job_run을 ok=true로 기록한다", async () => {
    const db = await createTestDb();
    const res = await runWeekly(db, okSteps());
    expect(res.status).toBe(200);
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "weekly"));
    expect(row.ok).toBe(true);
    expect(row.finishedAt).not.toBeNull();
    // 7 = evolution 스텝 폐지 후의 스텝 수(인박스 여정 §6.1 — 구 8에서 하나 줄었다).
    expect((row.summary as Record<string, unknown>).steps).toBe(7);
  });

  it("한 스텝이 던지면 weekly는 ok=false(부분 실패는 신선도에 안 잡힘)", async () => {
    const db = await createTestDb();
    const steps = okSteps();
    steps.s2 = async () => { throw new Error("rate limited"); };
    const res = await runWeekly(db, steps);
    expect(res.status).toBe(200); // 부분 실패 허용 — 200
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "weekly"));
    expect(row.ok).toBe(false);
  });

  it("in-flight 재진입(409)은 빈 weekly 행을 남기지 않는다", async () => {
    const db = await createTestDb();
    let release!: () => void;
    const slow = okSteps();
    slow.cwc = () => new Promise((r) => { release = () => r({ updated: 0 }); });

    const first = runWeekly(db, slow);
    const second = await runWeekly(db, okSteps());
    expect(second.status).toBe(409);
    // 409는 흔적을 지운다 — 이 시점 weekly 행은 첫 실행분 1개(진행 중)뿐.
    const midRows = await db.select().from(jobRuns).where(eq(jobRuns.job, "weekly"));
    expect(midRows.length).toBe(1);

    release();
    await first;
    const rows = await db.select().from(jobRuns).where(eq(jobRuns.job, "weekly"));
    expect(rows.length).toBe(1); // 첫 실행만 남음(409는 지워짐)
    expect(rows[0].ok).toBe(true);
  });
});
