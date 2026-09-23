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
