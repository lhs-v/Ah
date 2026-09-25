/**
 * job_runs의 진실은 `status`(+ finished_at) 한 칸이다(audit A33·A34·A35).
 *  A33: 소비자가 구 `ok` 불리언을 읽지 않는다 — 다시 연 버킷 행(finished_at null, ok=true 잔존)은 "성공"이 아니다.
 *       status 기본값 'ok'가 없다(값 없이 INSERT하면 status='ok' ∧ ok=false 모순 행이 생겼다) — 쓰기가 늘 명시한다.
 *  A34: 0051 백필이 남겼을 수 있는 enum 밖 job_policy 'judge' 행을 0056이 지운다.
 *  A35: /status 신선도 카드와 /status/jobs가 같은 원천(유효 정책 주기 · 종결된 ok ∪ partial 회차)으로 답한다.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { jobPolicy, jobRuns } from "@/db/schema";
import { createTestDb } from "../helpers/db";
import { loadRunFacts } from "@/jobs/state";
import { openRound } from "@/jobs/run-record";
import { saveJobPolicy } from "@/jobs/policy";
import { loadJobsState } from "@/jobs/view";
import { loadStatusData } from "@/ops/status-data";

const NOW = new Date("2026-09-23T03:00:00Z");
const DAY = 86_400_000;
const ago = (d: number) => new Date(NOW.getTime() - d * DAY);

describe("A33 — 소비자는 status(+finished_at)를 읽는다", () => {
  it("다시 연 버킷 행(finished_at null · ok=true 잔존)은 마지막 성공이 아니다", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "s2", startedAt: ago(3), finishedAt: ago(3), status: "ok", ok: true },
      { job: "s2", startedAt: ago(1), finishedAt: null, status: "ok", ok: true }, // 진행 중(재개봉 — 구 ok 잔존)
    ]);
    const facts = await loadRunFacts(db, "s2", true);
    expect(facts.lastOkAt).toEqual(ago(3));
  });

  it("회차를 열 때 status를 명시한다(스키마 기본값에 기대지 않는다)", async () => {
    const db = await createTestDb();
    const id = await openRound(db, "s2", NOW);
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.id, id));
    expect(row).toMatchObject({ status: "ok", ok: false, finishedAt: null });
  });

  it("status 없이 INSERT하면 DB가 거부한다(기본값 'ok' 제거)", async () => {
    const db = await createTestDb();
    await expect(db.insert(jobRuns).values({ job: "s2" } as typeof jobRuns.$inferInsert)).rejects.toThrow();
  });
});

describe("A34 — 0056이 enum 밖 job_policy 'judge' 행을 지운다", () => {
  it("0055까지 적용한 DB의 judge 행이 0056 뒤에 없다", async () => {
    const pg = new PGlite();
    const dir = path.join(process.cwd(), "drizzle");
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    const apply = async (f: string) => {
      for (const stmt of fs.readFileSync(path.join(dir, f), "utf8").split("--> statement-breakpoint")) await pg.exec(stmt);
    };
    const cut = files.findIndex((f) => f.startsWith("0056_"));
    expect(cut).toBeGreaterThan(0);
    for (const f of files.slice(0, cut)) await apply(f);
    await pg.exec(`INSERT INTO "job_policy" ("job_id", "enabled") VALUES ('judge', false), ('s2', false)`);
    for (const f of files.slice(cut)) await apply(f);
    const db = drizzle(pg, { schema });
    const ids = (await db.select({ id: jobPolicy.jobId }).from(jobPolicy)).map((r) => r.id);
    expect(ids).toEqual(["s2"]);
  });
});

describe("A35 — /status 신선도 카드 ≡ /status/jobs", () => {
  it("주기 덮어쓰기(s2 14일)와 partial 회차(429)를 두 화면이 같게 본다", async () => {
    const db = await createTestDb();
    await saveJobPolicy(db, "s2", { intervalDays: 14 });
    // 10일 전 partial 회차 하나 — 수확은 한 걸음 나아갔다(ok 회차는 없다).
    await db.insert(jobRuns).values({ job: "s2", startedAt: ago(10), finishedAt: ago(10), status: "partial", ok: false });

    const card = (await loadStatusData(db, NOW.getTime())).freshness.find((c) => c.source === "s2")!;
    const row = (await loadJobsState(db, NOW, { hasWork: async () => 0 })).jobs.find((j) => j.id === "s2")!;

    expect(row.cadence).toBe("14일마다");
    expect(card.intervalDays).toBe(14);                       // 구: 메타 기본 7 → 10일 경과가 warn
    expect(card.lastOk?.toISOString()).toBe(row.last?.at);   // 구: ok만 세어 null → stale
    expect(row.last?.status).toBe("partial");
    expect(card.status).toBe("fresh");
  });
});
