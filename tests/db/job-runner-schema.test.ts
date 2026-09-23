/**
 * 실행 구조 리뉴얼 0051(스펙 §4) — llm_policy·job_policy 두 표와 job_runs 확장(unit_count·provider·
 * model·status partial)이 실제 DDL로 PGlite에 먹히는가 + note_run_policy → llm_policy 백필이 값을
 * 옮기는가. createTestDb가 drizzle/*.sql을 파일명 정렬로 전량 돌리므로(tests/helpers/db.ts:7-17)
 * 여기가 0051의 실증이다.
 *
 * job_policy를 따로 못박는 이유: T2 로더는 "행이 없으면 메타 기본값, 저장 시 upsert"라서 pk 충돌
 * 동작(onConflictDoUpdate)이 곧 저장 계약이다. llm_policy 기본값을 못박는 이유: 창 0·0(=하루 종일)과
 * 정지 칸 null(=정지 아님)이 T3 판정의 전제다 — 구 표의 기본 창 0·8(밤에만)과 다르다.
 */
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/db/schema";
import { describe, it, expect } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import {
  llmPolicy, jobPolicy, jobRuns, LLM_PROVIDERS, JOB_RUN_STATUSES,
} from "@/db/schema";
import { JOB_IDS, JOB_STATUSES, JOB_RUN_NAMES } from "@/jobs/ids";

describe("잡 러너 어휘(0051 — 전부 text enum, DDL 불변)", () => {
  it("job_runs.job = JOB_RUN_NAMES · status = JOB_STATUSES(별칭 JOB_RUN_STATUSES는 같은 배열)", () => {
    expect([...jobRuns.job.enumValues]).toEqual([...JOB_RUN_NAMES]);
    expect([...jobRuns.status.enumValues]).toEqual([...JOB_STATUSES]);
    expect(JOB_RUN_STATUSES).toBe(JOB_STATUSES); // 값 두 벌 금지 — 참조가 같아야 한다
  });

  it("job_policy.job_id = JOB_IDS(과거 이름은 정책을 못 가진다) · provider 칸은 공급자 어휘", () => {
    expect([...jobPolicy.jobId.enumValues]).toEqual([...JOB_IDS]);
    expect([...llmPolicy.provider.enumValues]).toEqual([...LLM_PROVIDERS]);
    expect([...jobPolicy.provider.enumValues]).toEqual([...LLM_PROVIDERS]);
  });
});

describe("llm_policy(0051)", () => {
  it("빈 insert = 기본 행 — claude·폴백 켜짐·모델/effort 전부 CLI 기본(null)·창 0·0·상한 없음·정지 아님", async () => {
    const db = await createTestDb();
    expect(await db.select().from(llmPolicy)).toEqual([]); // 빈 DB에는 행이 없다(로더가 만든다 — T2)
    const [row] = await db.insert(llmPolicy).values({}).returning();
    expect(row).toMatchObject({
      id: "default", provider: "claude", fallback: true,
      claudeModel: null, claudeEffort: null, codexModel: null, codexEffort: null,
      windowStartHour: 0, windowEndHour: 0, dailyCap: null,
      pausedClaudeUntil: null, pausedCodexUntil: null,
    });
    expect(row.updatedAt).toBeInstanceOf(Date);
    // 싱글턴 — 같은 id 두 번째 insert는 pk가 거절한다.
    await expect(db.insert(llmPolicy).values({})).rejects.toThrow();
  });
});

describe("job_policy(0051)", () => {
  it("잡 id 하나 = 한 행 — 켜짐·나머지 null(= 메타 기본·전역 상속) · pk 중복 거절", async () => {
    const db = await createTestDb();
    const [row] = await db.insert(jobPolicy).values({ jobId: "verify.author" }).returning();
    expect(row).toMatchObject({
      jobId: "verify.author", enabled: true, perHour: null, intervalDays: null,
      provider: null, model: null, effort: null, manualRequestedAt: null,
    });
    expect(row.updatedAt).toBeInstanceOf(Date);
    await expect(db.insert(jobPolicy).values({ jobId: "verify.author" })).rejects.toThrow();
  });

  it("저장 = upsert(onConflictDoUpdate) — T2 saveJobPolicy·requestManual이 기대는 동작", async () => {
    const db = await createTestDb();
    const at = new Date("2026-09-23T05:00:00Z");
    for (const perHour of [3, 8]) {
      await db.insert(jobPolicy).values({ jobId: "enrich", perHour, manualRequestedAt: at })
        .onConflictDoUpdate({ target: jobPolicy.jobId, set: { perHour, manualRequestedAt: at, updatedAt: new Date() } });
    }
    const rows = await db.select().from(jobPolicy).where(eq(jobPolicy.jobId, "enrich"));
    expect(rows).toHaveLength(1);
    expect(rows[0].perHour).toBe(8);
    expect(rows[0].manualRequestedAt?.toISOString()).toBe(at.toISOString());
  });
});

describe("job_runs 확장(0051)", () => {
  it("unit_count 기본 0 · provider/model 기본 null — 과거 이름(weekly·notes) 행도 그대로 들어간다", async () => {
    const db = await createTestDb();
    const [legacy] = await db.insert(jobRuns).values({ job: "weekly" }).returning();
    expect(legacy.unitCount).toBe(0);
    expect(legacy.provider).toBeNull();
    expect(legacy.model).toBeNull();
    const [notes] = await db.insert(jobRuns).values({ job: "notes", status: "blocked" }).returning();
    expect(notes.status).toBe("blocked");
    const cols = await db.execute<{ column_name: string }>(
      sql`select column_name from information_schema.columns where table_name = 'job_runs'`,
    );
    const names = cols.rows.map((r) => r.column_name);
    for (const c of ["unit_count", "provider", "model"]) expect(names).toContain(c);
  });

  it("새 잡 id·partial·단위 수·실제 답한 공급자/모델 왕복(provider는 enum 없음 — judge의 ollama도 받는다)", async () => {
    const db = await createTestDb();
    const [run] = await db.insert(jobRuns).values({
      job: "verify.author", status: "partial", ok: false, unitCount: 3,
      provider: "codex", model: "gpt-6-astra", summary: { verified: 2, failed: 1 },
    }).returning();
    expect(run).toMatchObject({
      job: "verify.author", status: "partial", unitCount: 3, provider: "codex", model: "gpt-6-astra",
    });
    const [judge] = await db.insert(jobRuns).values({ job: "judge", provider: "ollama", model: "qwen3:14b" }).returning();
    expect(judge.provider).toBe("ollama");
  });
});

/**
 * 백필은 **0051을 적용하는 순간 한 번** 도는 문장이라, createTestDb(빈 DB에 전량 적용) 경로에서는 옮길
 * 행이 없다. 그래서 **0050까지만 적용한 DB**(= 0051 직전 실DB의 모양)에 구 표 행을 심고 0051 파일을 통째로
 * 적용한다 — 문장을 테스트에 복사하지 않고 파일을 그대로 돌리는 것이 핵심이다(복사하면 SQL을 고쳐도
 * 테스트는 옛 문장을 계속 통과시킨다).
 *
 * createTestDb를 쓰지 않는 둘째 이유: T10의 0052가 note_run_policy를 DROP한 뒤에도 이 테스트는 살아
 * 있어야 한다 — 0051에서 멈추므로 뒤 마이그레이션에 영향받지 않는다. 시드도 같은 이유로 drizzle 심볼
 * (noteRunPolicy — T10이 지운다)이 아니라 raw SQL이다.
 */
const MIGRATIONS_DIR = path.join(process.cwd(), "drizzle");
const THIS_MIGRATION = "0051_job_runner.sql";
const BACKFILL_MARK = "backfill(0051)";

async function applyFile(pg: PGlite, file: string): Promise<void> {
  const text = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
  for (const stmt of text.split("--> statement-breakpoint")) await pg.exec(stmt);
}

/** 0050까지 적용한 PGlite — createTestDb(tests/helpers/db.ts:7-17)와 같은 적용 규칙(파일명 정렬·breakpoint 분할)을 0051 앞에서 멈춘다. */
async function dbBefore0051() {
  const pg = new PGlite();
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    if (f >= THIS_MIGRATION) break;
    await applyFile(pg, f);
  }
  return { pg, db: drizzle(pg, { schema }) };
}

describe("0051 백필 — note_run_policy 1행 → llm_policy 1행", () => {
  it("마커 문장은 정확히 2개(llm_policy → job_policy R3 순, 둘 다 INSERT … SELECT) — 사라지거나 늘면 여기서 먼저 깨진다", () => {
    const text = fs.readFileSync(path.join(MIGRATIONS_DIR, THIS_MIGRATION), "utf8");
    const marked = text.split("--> statement-breakpoint").filter((s) => s.includes(BACKFILL_MARK));
    expect(marked).toHaveLength(2);
    expect(marked[0]).toMatch(/INSERT INTO "llm_policy"/);
    expect(marked[1]).toMatch(/INSERT INTO "job_policy"/);
    expect(text).not.toMatch(/DROP TABLE/); // DROP은 T10의 0052(⚑ 결정)
  });

  it("값 이관 — provider·fallback·model→claude_model·effort→claude_effort·codex_model·창 2칸, limit:claude → paused_claude_until = reset_at", async () => {
    const { pg, db } = await dbBefore0051();
    await pg.exec(`
      INSERT INTO "note_run_policy"
        ("id", "enabled", "limit_per_run", "enrich_limit_per_run", "verify_limit_per_run",
         "window_start_hour", "window_end_hour", "model", "effort", "provider", "fallback", "codex_model",
         "paused_reason", "paused_at", "reset_at")
      VALUES ('default', false, 7, 3, 2, 1, 7, 'sonnet', 'high', 'codex', false, 'gpt-5.5',
              'limit:claude', '2026-09-23 10:00:00', '2026-09-24 03:00:00')`);
    await applyFile(pg, THIS_MIGRATION);
    const rows = await db.select().from(llmPolicy);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "default", provider: "codex", fallback: false,
      claudeModel: "sonnet", claudeEffort: "high", codexModel: "gpt-5.5",
      codexEffort: null,  // 구 effort는 claude 어휘였다 — codex 칸으로 복제하지 않는다(스펙 §1 누수의 교정)
      windowStartHour: 1, windowEndHour: 7,  // 사람이 고른 창은 그대로(새 기본 0·0으로 덮지 않는다)
      dailyCap: null, pausedCodexUntil: null,
    });
    expect(rows[0].pausedClaudeUntil?.toISOString()).toBe("2026-09-24T03:00:00.000Z");
    // job_policy — 회차 예산 3종(7·3·2)은 단위가 달라 옮기지 않지만(메타 기본값), enabled=false는 예외다
    // (R3 — ⚑ 결정 A8/B9): 꺼 둔 러너가 병합으로 조용히 켜지지 않도록 JOB_IDS 14개 전부에 enabled=false
    // 행을 심는다. 나머지 칸(perHour·intervalDays·provider·model·effort·manualRequestedAt)은 null(= 전역 상속).
    const jobRows = await db.select().from(jobPolicy);
    expect(jobRows).toHaveLength(JOB_IDS.length);
    expect(jobRows.map((r) => r.jobId).sort()).toEqual([...JOB_IDS].sort());
    for (const r of jobRows) {
      expect(r).toMatchObject({
        enabled: false, perHour: null, intervalDays: null, provider: null, model: null, effort: null,
        manualRequestedAt: null,
      });
    }
  });

  it("limit:codex에 reset_at 없음 → paused_codex_until = 적용 시각 + 1시간(수동 재개 칸이 없어 보수적 1시간) · enabled 미지정(기본 true)이면 job_policy는 비어 있다(R3 조건 미충족)", async () => {
    const { pg, db } = await dbBefore0051();
    await pg.exec(`
      INSERT INTO "note_run_policy" ("id", "paused_reason", "paused_at", "reset_at")
      VALUES ('default', 'limit:codex', '2026-09-23 10:00:00', NULL)`);
    await applyFile(pg, THIS_MIGRATION);
    // 세션 시간대와 무관하게 재기 위해 DB 안에서 localtimestamp와의 차를 잰다(now()가 timestamp 칸에 들어갈
    // 때와 같은 변환 규칙 — tests/db/pg-options.test.ts의 시간대 경고 참조).
    const res = await pg.query<{ secs: number; claude: string | null }>(`
      SELECT extract(epoch FROM ("paused_codex_until" - localtimestamp))::float8 AS secs,
             "paused_claude_until" AS claude
      FROM "llm_policy"`);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].secs).toBeGreaterThan(3500);
    expect(res.rows[0].secs).toBeLessThanOrEqual(3600);
    expect(res.rows[0].claude).toBeNull();
    expect(await db.select().from(jobPolicy)).toEqual([]); // enabled 컬럼 미지정 → note_run_policy 기본 true → R3 불발동
  });

  it("구 표에 행이 없으면 llm_policy도 비어 있다(로더가 기본 행을 만든다 — T2) · 정지 아님 행은 두 칸 다 null · 두 경우 다 job_policy도 비어 있다", async () => {
    const empty = await dbBefore0051();
    await applyFile(empty.pg, THIS_MIGRATION);
    expect(await empty.db.select().from(llmPolicy)).toEqual([]);
    expect(await empty.db.select().from(jobPolicy)).toEqual([]); // 구 행 자체가 없다 — R3는 "옮길 값"이 있을 때만

    const plain = await dbBefore0051();
    // 구 기본 행(창 0·8) + 낡은 reset_at 잔재(사유는 null) — 사유가 없으면 정지로 읽지 않는다.
    await plain.pg.exec(`INSERT INTO "note_run_policy" ("id", "reset_at") VALUES ('default', '2026-09-01 00:00:00')`);
    await applyFile(plain.pg, THIS_MIGRATION);
    const [row] = await plain.db.select().from(llmPolicy);
    expect(row).toMatchObject({
      provider: "claude", fallback: true, claudeModel: null, claudeEffort: null, codexModel: null,
      windowStartHour: 0, windowEndHour: 8, pausedClaudeUntil: null, pausedCodexUntil: null,
    });
    expect(await plain.db.select().from(jobPolicy)).toEqual([]); // enabled 미지정 → 기본 true → R3 불발동
  });
});
