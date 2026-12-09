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
import { eq, getTableColumns, sql } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import {
  llmPolicy, jobPolicy, jobRuns, LLM_PROVIDERS,
} from "@/db/schema";
import { JOB_IDS, JOB_STATUSES, JOB_RUN_NAMES } from "@/jobs/ids";

/** 0051 시점의 llm_policy 열 — 뒤 마이그레이션이 더한 열(0083 paused_agy_until · 0084 fallback_provider · agy_model · agy_effort)은 0051까지만 적용한 DB에 없고,
 *  0085가 지운 옛 폴백 스위치(fallback)는 지금 스키마에 없어 SQL 칸으로 읽는다. */
const LLM_POLICY_AT_0051 = (() => {
  const { pausedAgyUntil: _a, fallbackProvider: _b, agyModel: _c, agyEffort: _d, ...cols } = getTableColumns(llmPolicy);
  return { ...cols, fallback: sql<boolean>`"fallback"` };
})();

describe("잡 러너 어휘(0051 — 전부 text enum, DDL 불변)", () => {
  it("job_runs.job = JOB_RUN_NAMES · status = JOB_STATUSES", () => {
    expect([...jobRuns.job.enumValues]).toEqual([...JOB_RUN_NAMES]);
    expect([...jobRuns.status.enumValues]).toEqual([...JOB_STATUSES]);
  });

  it("job_policy.job_id = JOB_IDS(과거 이름은 정책을 못 가진다) · provider 칸은 공급자 어휘(전역 칸도 같다 — 0084 공급자 셋은 같은 줄)", () => {
    expect([...jobPolicy.jobId.enumValues]).toEqual([...JOB_IDS]);
    expect([...llmPolicy.provider.enumValues]).toEqual([...LLM_PROVIDERS]);
    expect([...llmPolicy.fallbackProvider.enumValues]).toEqual([...LLM_PROVIDERS]);
    expect([...jobPolicy.provider.enumValues]).toEqual([...LLM_PROVIDERS]);
  });
});

describe("llm_policy(0051)", () => {
  it("빈 insert = 기본 행 — claude·폴백 codex(0084 — 옛 '폴백 켜짐')·모델/effort 전부 CLI 기본(null)·창 0·0·상한 없음·정지 아님", async () => {
    const db = await createTestDb();
    expect(await db.select().from(llmPolicy)).toEqual([]); // 빈 DB에는 행이 없다(로더가 만든다 — T2)
    const [row] = await db.insert(llmPolicy).values({}).returning();
    expect(row).toMatchObject({
      id: "default", provider: "claude", fallbackProvider: "codex",
      claudeModel: null, claudeEffort: null, codexModel: null, codexEffort: null, agyModel: null, agyEffort: null,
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
    const [legacy] = await db.insert(jobRuns).values({ job: "weekly", status: "ok" }).returning();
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
      job: "verify.author", status: "partial", unitCount: 3,
      provider: "codex", model: "gpt-6.2-astra", summary: { verified: 2, failed: 1 },
    }).returning();
    expect(run).toMatchObject({
      job: "verify.author", status: "partial", unitCount: 3, provider: "codex", model: "gpt-6.2-astra",
    });
    const [judge] = await db.insert(jobRuns).values({ job: "judge", status: "ok", provider: "ollama", model: "qwen3:14b" }).returning();
    expect(judge.provider).toBe("ollama");
  });
});

describe("job_runs.ok 삭제(0057 — 감사 B6 이월 6)", () => {
  it("마이그레이션 뒤 ok 컬럼이 없다 · 스키마 객체에도 없다(진실은 status + finished_at 한 칸)", async () => {
    const db = await createTestDb();
    const cols = await db.execute<{ column_name: string }>(
      sql`select column_name from information_schema.columns where table_name = 'job_runs'`,
    );
    const names = cols.rows.map((r) => r.column_name);
    expect(names).not.toContain("ok");
    expect(names).toEqual(expect.arrayContaining(["status", "finished_at", "unit_count"]));
    expect(Object.keys(jobRuns)).not.toContain("ok");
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

/** 0051 직후의 job_policy 행. 뒤 마이그레이션이 이 표에 더한 칸(0082 폴백 묶음)은 이 DB에 없다 — select()는 모든 칸을 불러 깨지므로 그때 있던 칸만 읽는다. */
const jobPolicyAt0051 = (db: Awaited<ReturnType<typeof dbBefore0051>>["db"]) => db.select({
  jobId: jobPolicy.jobId, enabled: jobPolicy.enabled, perHour: jobPolicy.perHour, intervalDays: jobPolicy.intervalDays,
  provider: jobPolicy.provider, model: jobPolicy.model, effort: jobPolicy.effort, manualRequestedAt: jobPolicy.manualRequestedAt,
}).from(jobPolicy);

/** R3 백필 job_policy 14행의 고정 목록 — SQL 배열 리터럴과 같은 값을 JOB_IDS와 **독립으로** 적는다(한쪽만 바뀌면 여기서 깨진다). */
const R3_ALL_14 = [
  "note", "suggest", "enrich", "verify.benchmark", "verify.author", "verify.institution",
  "curate", "judge", "cwc", "github", "conferences", "s2", "authors", "rebuild",
];
const VERIFY_3 = ["verify.author", "verify.benchmark", "verify.institution"];

/** 구 표 1행을 심는다 — 예산 두 칸은 매번 명시한다(구 기본값이 0 = 끔이라 생략하면 예산 0 갈래가 발동한다). */
async function seedOld(pg: PGlite, cols: Record<string, string | number | boolean | null>): Promise<void> {
  const lit = (v: string | number | boolean | null) => (v === null ? "NULL" : typeof v === "string" ? `'${v}'` : String(v));
  const keys = ["id", ...Object.keys(cols)];
  const vals = ["'default'", ...Object.values(cols).map(lit)];
  await pg.exec(`INSERT INTO "note_run_policy" (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${vals.join(", ")})`);
}

/** 정지 칸 두 개를 DB 안에서 잰다 — 적용 시각 기준 초(세션 시간대 무관, localtimestamp는 now()가 timestamp 칸에 들어갈 때와 같은 변환). */
async function pausedSecs(pg: PGlite) {
  const res = await pg.query<{ claude: number | null; codex: number | null }>(`
    SELECT extract(epoch FROM ("paused_claude_until" - localtimestamp))::float8 AS claude,
           extract(epoch FROM ("paused_codex_until" - localtimestamp))::float8 AS codex
    FROM "llm_policy"`);
  expect(res.rows).toHaveLength(1);
  return res.rows[0];
}
const expectAboutOneHour = (secs: number | null) => {
  expect(secs).not.toBeNull();
  expect(secs!).toBeGreaterThan(3500);
  expect(secs!).toBeLessThanOrEqual(3600);
};

describe("0051 백필 — note_run_policy 1행 → llm_policy 1행 + job_policy 끔 이관(enabled=false 14행 · 예산 0 → enrich / verify 3종)", () => {
  it("마커 문장은 정확히 2개(llm_policy → job_policy R3 순, 둘 다 INSERT … SELECT) — 사라지거나 늘면 여기서 먼저 깨진다", () => {
    const text = fs.readFileSync(path.join(MIGRATIONS_DIR, THIS_MIGRATION), "utf8");
    const marked = text.split("--> statement-breakpoint").filter((s) => s.includes(BACKFILL_MARK));
    expect(marked).toHaveLength(2);
    expect(marked[0]).toMatch(/INSERT INTO "llm_policy"/);
    expect(marked[1]).toMatch(/INSERT INTO "job_policy"/);
    expect(text).not.toMatch(/DROP TABLE/); // DROP은 T10의 0052(⚑ 결정)
  });

  it("값 이관 — provider·fallback·model→claude_model·effort→claude_effort·codex_model·창 2칸, limit:claude → paused_claude_until = reset_at · enabled=false와 예산 0이 겹쳐도 14행", async () => {
    const { pg, db } = await dbBefore0051();
    await pg.exec(`
      INSERT INTO "note_run_policy"
        ("id", "enabled", "limit_per_run", "enrich_limit_per_run", "verify_limit_per_run",
         "window_start_hour", "window_end_hour", "model", "effort", "provider", "fallback", "codex_model",
         "paused_reason", "paused_at", "reset_at")
      VALUES ('default', false, 7, 0, 0, 1, 7, 'sonnet', 'high', 'codex', false, 'gpt-6.2-sol',
              'limit:claude', '2026-09-23 10:00:00', '2026-09-24 03:00:00')`);
    await applyFile(pg, THIS_MIGRATION);
    const rows = await db.select(LLM_POLICY_AT_0051).from(llmPolicy);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "default", provider: "codex", fallback: false,
      claudeModel: "sonnet", claudeEffort: "high", codexModel: "gpt-6.2-sol",
      codexEffort: null,  // 구 effort는 claude 어휘였다 — codex 칸으로 복제하지 않는다(스펙 §1 누수의 교정)
      windowStartHour: 1, windowEndHour: 7,  // 사람이 고른 창은 그대로(새 기본 0·0으로 덮지 않는다)
      dailyCap: null, pausedCodexUntil: null,
    });
    expect(rows[0].pausedClaudeUntil?.toISOString()).toBe("2026-09-24T03:00:00.000Z");
    // job_policy — 회차 예산 숫자(7)는 단위가 달라 옮기지 않지만(메타 기본값), "꺼져 있었다"는 옮긴다:
    // enabled=false(R3 — ⚑ 결정 A8/B9)면 14개 전부 enabled=false. 여기서는 예산 0 두 갈래(enrich·verify 3종)도
    // 동시에 발동하는데, ON CONFLICT DO NOTHING이 흡수해 여전히 14행이다(중복·오류 없음).
    // 나머지 칸(perHour·intervalDays·provider·model·effort·manualRequestedAt)은 null(= 전역 상속).
    const jobRows = await jobPolicyAt0051(db);
    expect(jobRows).toHaveLength(14);
    expect(jobRows.map((r) => r.jobId).sort()).toEqual([...R3_ALL_14].sort());
    for (const r of jobRows) {
      expect(r).toMatchObject({
        enabled: false, perHour: null, intervalDays: null, provider: null, model: null, effort: null,
        manualRequestedAt: null,
      });
    }
  });

  it("정지 사유 → 공급자별 until(reset_at 없으면 적용 시각 + 1시간 · 모르는 공급자는 정지 아님) · 예산 0 → 그 잡만 끔(enrich 1행 / verify 3행 / 둘 다 >0이면 무행)", async () => {
    // (a) limit:codex · reset 없음 · enrich 0 · verify 10 → codex +1h · enrich만 false 행.
    const a = await dbBefore0051();
    await seedOld(a.pg, { paused_reason: "limit:codex", paused_at: "2026-09-23 10:00:00", reset_at: null, enrich_limit_per_run: 0, verify_limit_per_run: 10 });
    await applyFile(a.pg, THIS_MIGRATION);
    const pa = await pausedSecs(a.pg);
    expectAboutOneHour(pa.codex);
    expect(pa.claude).toBeNull();
    const aRows = await jobPolicyAt0051(a.db);
    expect(aRows.map((r) => [r.jobId, r.enabled])).toEqual([["enrich", false]]);

    // (b) limit:claude · reset 없음 · enrich 10 · verify 0 → claude +1h · 검증 3종만 false 행.
    const b = await dbBefore0051();
    await seedOld(b.pg, { paused_reason: "limit:claude", reset_at: null, enrich_limit_per_run: 10, verify_limit_per_run: 0 });
    await applyFile(b.pg, THIS_MIGRATION);
    const pb = await pausedSecs(b.pg);
    expectAboutOneHour(pb.claude);
    expect(pb.codex).toBeNull();
    const bRows = await jobPolicyAt0051(b.db);
    expect(bRows.map((r) => r.jobId).sort()).toEqual(VERIFY_3);
    for (const r of bRows) expect(r.enabled).toBe(false);

    // (c) limit:codex · reset 있음 · 둘 다 >0 → paused_codex_until = reset_at 그대로 · job_policy 무행(enabled 기본 true).
    const c = await dbBefore0051();
    await seedOld(c.pg, { paused_reason: "limit:codex", reset_at: "2026-09-24 03:00:00", enrich_limit_per_run: 10, verify_limit_per_run: 10 });
    await applyFile(c.pg, THIS_MIGRATION);
    const [cRow] = await c.db.select(LLM_POLICY_AT_0051).from(llmPolicy);
    expect(cRow.pausedCodexUntil?.toISOString()).toBe("2026-09-24T03:00:00.000Z");
    expect(cRow.pausedClaudeUntil).toBeNull();
    expect(await jobPolicyAt0051(c.db)).toEqual([]);

    // (d) limit:ollama(형식은 맞지만 모르는 공급자) → 두 칸 다 null(정지로 읽지 않는다).
    const d = await dbBefore0051();
    await seedOld(d.pg, { paused_reason: "limit:ollama", reset_at: "2026-09-24 03:00:00", enrich_limit_per_run: 5, verify_limit_per_run: 5 });
    await applyFile(d.pg, THIS_MIGRATION);
    const [dRow] = await d.db.select(LLM_POLICY_AT_0051).from(llmPolicy);
    expect(dRow).toMatchObject({ pausedClaudeUntil: null, pausedCodexUntil: null });
    expect(await jobPolicyAt0051(d.db)).toEqual([]);
  });

  it("구 표에 행이 없으면 llm_policy·job_policy 둘 다 비어 있다(로더가 기본 행을 만든다 — T2) · 구 기본 행은 정지 아님 + 예산 0 기본값이라 enrich·verify 3종만 끔", async () => {
    const empty = await dbBefore0051();
    await applyFile(empty.pg, THIS_MIGRATION);
    expect(await empty.db.select(LLM_POLICY_AT_0051).from(llmPolicy)).toEqual([]);
    expect(await jobPolicyAt0051(empty.db)).toEqual([]); // 구 행 자체가 없다 — 끔 이관은 "옮길 값"이 있을 때만

    const plain = await dbBefore0051();
    // 구 기본 행(창 0·8 · enrich/verify 예산 기본 0 = 끔) + 낡은 reset_at 잔재(사유는 null) — 사유가 없으면 정지로 읽지 않는다.
    await plain.pg.exec(`INSERT INTO "note_run_policy" ("id", "reset_at") VALUES ('default', '2026-09-01 00:00:00')`);
    await applyFile(plain.pg, THIS_MIGRATION);
    const [row] = await plain.db.select(LLM_POLICY_AT_0051).from(llmPolicy);
    expect(row).toMatchObject({
      provider: "claude", fallback: true, claudeModel: null, claudeEffort: null, codexModel: null,
      windowStartHour: 0, windowEndHour: 8, pausedClaudeUntil: null, pausedCodexUntil: null,
    });
    // enabled 기본 true → R3 불발동. 예산 두 칸은 구 기본 0(= 한 번도 켠 적 없음) → 그 넷만 끔으로 이관.
    const plainRows = await jobPolicyAt0051(plain.db);
    expect(plainRows.map((r) => r.jobId).sort()).toEqual(["enrich", ...VERIFY_3]);
    for (const r of plainRows) expect(r.enabled).toBe(false);
  });
});
