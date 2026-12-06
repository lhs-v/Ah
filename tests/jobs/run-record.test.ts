/**
 * 잡 실행 기록(실행 구조 리뉴얼 Task 7 · 스펙 §5) — 즉시·배치 잡은 같은 60분 버킷을 한 행에 누적하되 단위가
 * 도는 동안은 그 행을 열어 둔다(finished_at null = "진행 중" — 판정 R38). 회차 잡(주기 + judge)은 회차마다
 * 행을 **먼저** 연다(좌초 추적). LLM 호출 수는 러너 counters 한 곳(R35), blocked 요약은 고정 형상(R37).
 * PGlite로 SQL까지 본다. vitest env TZ=UTC라 로컬 자정 = UTC 자정이다(todayLlmCalls).
 */
import { describe, it, expect } from "vitest";
import { and, desc, eq, isNull } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { jobRuns } from "@/db/schema";
import { JOB_IDS, type JobId } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import type { UnitResult } from "@/jobs/runners/types";
import { abortUnfinishedRuns } from "@/ops/job-runs";
import {
  recordUnitStart, recordUnitEnd, openRound, closeRound, bucketStart, bucketStatus, llmCallsOf, todayLlmCalls,
  BUCKET_MS, type LimitHit,
} from "@/jobs/run-record";

const T = (hhmm: string) => new Date(`2026-09-23T${hhmm}:00Z`);
const unit = (over: Partial<UnitResult> = {}): UnitResult => ({ status: "ok", unitId: "p1", counters: {}, ...over });
const rowsOf = (db: TestDb, job: JobId) =>
  db.select().from(jobRuns).where(eq(jobRuns.job, job)).orderBy(desc(jobRuns.startedAt));
/** 단위 하나를 시작→끝까지 기록한다(데몬 걸음과 같은 두 박자). */
async function recordOne(db: TestDb, job: JobId, u: UnitResult, at: Date, limit: LimitHit | null = null) {
  const open = await recordUnitStart(db, job, at);
  return recordUnitEnd(db, open, u, { limit }, at);
}

describe("bucketStart · bucketStatus (순수)", () => {
  it("버킷은 정시 60분 — 경계는 다음 버킷", () => {
    expect(BUCKET_MS).toBe(3_600_000);
    expect(bucketStart(T("03:59"))).toEqual(T("03:00"));
    expect(bucketStart(T("04:00"))).toEqual(T("04:00"));
  });
  it.each([
    [{ unitsOk: 3, unitsFailed: 0, unitsBlocked: 0 }, "ok"],
    [{ unitsOk: 2, unitsFailed: 1, unitsBlocked: 0 }, "partial"],
    [{ unitsOk: 0, unitsFailed: 2, unitsBlocked: 0 }, "failed"],
    [{ unitsOk: 5, unitsFailed: 1, unitsBlocked: 1 }, "blocked"],
    [{ unitsOk: 0, unitsFailed: 0, unitsBlocked: 1 }, "blocked"],
    // 단위 partial(착지했지만 곁일 일부 실패)은 실패로 세지 않고 "일부" 쪽에 합류한다
    [{ unitsOk: 0, unitsFailed: 0, unitsBlocked: 0, unitsPartial: 1 }, "partial"],
    [{ unitsOk: 0, unitsFailed: 2, unitsBlocked: 0, unitsPartial: 1 }, "partial"],
  ] as const)("%o → %s (blocked > 전부 실패 > 일부 실패·partial > ok)", (t, want) => {
    expect(bucketStatus(t)).toBe(want);
  });
});

describe("recordUnitStart · recordUnitEnd — 단위가 도는 동안 버킷 행은 열려 있다(판정 R38)", () => {
  it("첫 단위: 시작이 행을 연다(finished_at null = 진행 중) → 끝이 집계하고 닫는다", async () => {
    const db = await createTestDb();
    const open = await recordUnitStart(db, "note", T("03:10"));
    expect(open).toMatchObject({ created: true, prevFinishedAt: null });
    // "진행 중" 술어는 회차·버킷 공통 — finished_at IS NULL ∧ job
    const running = await db.select().from(jobRuns).where(and(eq(jobRuns.job, "note"), isNull(jobRuns.finishedAt)));
    expect(running).toHaveLength(1);
    expect(running[0]).toMatchObject({ id: open.runId, startedAt: T("03:10"), unitCount: 0 });
    const r = await recordUnitEnd(db, open,
      unit({ counters: { deposited: 2, llmClaude: 2, llmCodex: 0, llmFallbacks: 0 }, provider: "claude", model: "opus" }),
      { limit: null }, T("03:12"));
    expect(r).toEqual({ runId: open.runId, status: "ok", unitCount: 1 });
    const [row] = await rowsOf(db, "note");
    expect(row).toMatchObject({
      startedAt: T("03:10"), finishedAt: T("03:12"), unitCount: 1, status: "ok", provider: "claude", model: "opus",
    });
    expect(row.summary).toMatchObject({ deposited: 2, llmClaude: 2, unitsOk: 1, unitsFailed: 0, unitsBlocked: 0, lastUnitId: "p1" });
    expect(await abortUnfinishedRuns(db)).toBe(0); // 닫힌 뒤에는 좌초 종결 대상이 아니다
  });

  it("같은 버킷의 다음 단위 — 같은 행을 다시 열었다(진행 중) 닫는다 · unit_count +1 · counters 합산(llm 칸도 러너 값 그대로) · 공급자/모델은 최신", async () => {
    const db = await createTestDb();
    const a = await recordOne(db, "note",
      unit({ counters: { deposited: 2, llmClaude: 2 }, provider: "claude", model: "opus" }), T("03:10"));
    const open = await recordUnitStart(db, "note", T("03:40"));
    expect(open).toEqual({ runId: a!.runId, created: false, prevFinishedAt: T("03:10") });
    expect((await rowsOf(db, "note"))[0].finishedAt).toBeNull(); // 다시 열림 = 진행 중
    const b = await recordUnitEnd(db, open,
      unit({ unitId: "p2", counters: { deposited: 1, autoApplied: 1, llmCodex: 1, llmFallbacks: 1 }, provider: "codex", model: "gpt-6.2-astra" }),
      { limit: null }, T("03:41"));
    expect(b).toMatchObject({ runId: a!.runId, unitCount: 2 });
    const rows = await rowsOf(db, "note");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      startedAt: T("03:10"), finishedAt: T("03:41"), unitCount: 2, provider: "codex", model: "gpt-6.2-astra",
    });
    expect(rows[0].summary).toMatchObject({
      deposited: 3, autoApplied: 1, llmClaude: 2, llmCodex: 1, llmFallbacks: 1, unitsOk: 2, lastUnitId: "p2",
    });
  });

  it("공급자를 싣지 않은 단위는 앞선 공급자 칸을 지우지 않는다", async () => {
    const db = await createTestDb();
    await recordOne(db, "enrich", unit({ provider: "claude", model: "sonnet" }), T("03:10"));
    await recordOne(db, "enrich", unit({ unitId: "c2" }), T("03:20"));
    const [row] = await rowsOf(db, "enrich");
    expect(row).toMatchObject({ unitCount: 2, provider: "claude", model: "sonnet" });
  });

  it("다음 버킷·다른 잡은 다른 행", async () => {
    const db = await createTestDb();
    await recordOne(db, "note", unit(), T("03:10"));
    await recordOne(db, "note", unit(), T("04:05"));
    await recordOne(db, "enrich", unit(), T("03:20"));
    expect(await rowsOf(db, "note")).toHaveLength(2);
    expect(await rowsOf(db, "enrich")).toHaveLength(1);
  });

  it("status — 일부 실패 partial(사유 lastError) · 전부 실패 failed · 한도 하나라도 blocked(재개 뒤 성공해도 남는다)", async () => {
    const db = await createTestDb();
    await recordOne(db, "note", unit(), T("03:00"));
    await recordOne(db, "note", unit({ status: "failed", unitId: "p2", error: "parse" }), T("03:05"));
    const [n] = await rowsOf(db, "note");
    expect(n).toMatchObject({ status: "partial" });
    expect(n.summary).toMatchObject({ unitsOk: 1, unitsFailed: 1, lastError: "parse" });
    expect(n.summary).not.toHaveProperty("error"); // 버킷은 "행 전체 예외" 키를 쓰지 않는다(계약 해석 2)

    await recordOne(db, "enrich", unit({ status: "failed", error: "x" }), T("03:00"));
    expect((await rowsOf(db, "enrich"))[0]).toMatchObject({ status: "failed" });

    const reset = T("08:00");
    await recordOne(db, "suggest", unit(), T("03:00"));
    await recordOne(db, "suggest",
      unit({ status: "blocked", error: "한도(claude · 재설정 …)", provider: "claude", resetAt: reset }), T("03:10"),
      { provider: "claude", resetAt: reset });
    await recordOne(db, "suggest", unit(), T("03:20"));
    const [s] = await rowsOf(db, "suggest");
    expect(s).toMatchObject({ status: "blocked", unitCount: 3 });
    expect(s.summary).toMatchObject({ unitsOk: 2, unitsBlocked: 1, blockedReason: "limit:claude", resetAt: reset.toISOString() });
  });

  it("단위 partial은 실패로 세지 않는다 — unitsPartial 칸 · 버킷 partial · 사유는 lastError", async () => {
    const db = await createTestDb();
    await recordOne(db, "verify.author", unit({ status: "partial", unitId: "a/b", error: "auto 버킷 실패" }), T("03:00"));
    const [row] = await rowsOf(db, "verify.author");
    expect(row).toMatchObject({ status: "partial", unitCount: 1 });
    expect(row.summary).toMatchObject({
      unitsOk: 0, unitsFailed: 0, unitsBlocked: 0, unitsPartial: 1, lastError: "auto 버킷 실패",
    });
  });

  it("blocked 요약은 고정 형상 { blockedReason: \"limit:<provider>\", resetAt: ISO|null }(판정 R37) — 한도 문장은 싣지 않고, 한도 사실 없는 blocked는 배선 고장", async () => {
    const db = await createTestDb();
    await recordOne(db, "enrich",
      unit({ status: "blocked", error: "한도(codex · 재설정 미상)", provider: "codex" }), T("03:00"),
      { provider: "codex", resetAt: null });
    const [row] = await rowsOf(db, "enrich");
    expect(row.summary).toMatchObject({ blockedReason: "limit:codex", resetAt: null }); // resetAt null = 화면 "재개 예정(추정)"
    expect(JSON.stringify(row.summary)).not.toContain("한도(");
    const open = await recordUnitStart(db, "enrich", T("03:05"));
    await expect(recordUnitEnd(db, open, unit({ status: "blocked" }), { limit: null }, T("03:05"))).rejects.toThrow(/limit/);
    // 던지기 전에 열린 행을 failed 단위로 닫는다 — "진행 중"이 거짓으로 남지 않게
    const [after] = await rowsOf(db, "enrich");
    expect(after).toMatchObject({ finishedAt: T("03:05"), unitCount: 2 });
    expect(after.summary).toMatchObject({ unitsFailed: 1, unitsBlocked: 1, lastError: expect.stringMatching(/limit/) });
  });

  // 이미 정지 중이라 부르지 않은 막힘(종류의 공급자가 판정 뒤 멈춘 경합 — kind-caller.ts ProviderPausedError)은 한도가 아니다: limit 없이 blocked로 세되 한도 요약 칸(blockedReason·resetAt)은
  // 쓰지 않는다 — 쓰면 앞서 남은 진짜 한도 기록(화면의 정지 추정 재료 view.ts pauseEstimated)이 가짜 값으로 덮인다.
  it("blocker paused의 blocked 단위는 limit 없이 센다 — blocked 집계만 +1 · 한도 요약 칸·공급자 칸은 건드리지 않는다(앞선 한도 기록을 지우지 않는다)", async () => {
    const db = await createTestDb();
    await recordOne(db, "note", unit({ status: "blocked", provider: "codex", error: "한도(codex · …)" }), T("03:00"), { provider: "codex", resetAt: T("05:00") });
    await recordOne(db, "note", unit({ unitId: "p2", status: "blocked", blocker: "paused", error: "쓸 공급자가 정지 중이다" }), T("03:10"));
    const [row] = await rowsOf(db, "note");
    expect(row).toMatchObject({ status: "blocked", unitCount: 2, provider: "codex" });
    expect(row.summary).toMatchObject({ unitsBlocked: 2, lastUnitId: "p2", blockedReason: "limit:codex", resetAt: T("05:00").toISOString() });
    const fresh = await createTestDb();
    await recordOne(fresh, "note", unit({ status: "blocked", blocker: "paused", error: "쓸 공급자가 정지 중이다" }), T("03:00"));
    const [only] = await rowsOf(fresh, "note");
    expect(only).toMatchObject({ status: "blocked", unitCount: 1, provider: null });
    expect(only.summary).toMatchObject({ unitsBlocked: 1 });
    expect(only.summary).not.toHaveProperty("blockedReason");
    expect(only.summary).not.toHaveProperty("resetAt");
  });

  it("회차도 같다 — 한도 사실 없는 blocked는 회차 행을 failed로 닫은 뒤 던진다", async () => {
    const db = await createTestDb();
    const id = await openRound(db, "curate", T("03:00"));
    await expect(closeRound(db, id, { status: "blocked", unitCount: 0, counters: {} }, { limit: null }, T("03:01")))
      .rejects.toThrow(/limit/);
    const [row] = await rowsOf(db, "curate");
    expect(row).toMatchObject({ finishedAt: T("03:01"), status: "failed" });
    expect(row.summary).toMatchObject({ error: expect.stringMatching(/limit/) });
  });

  it("빈손 단위(unitId \"\")는 흔적을 남기지 않는다 — 새로 연 행은 지우고, 다시 연 행은 앞 종료 시각으로 되돌린다", async () => {
    const db = await createTestDb();
    const first = await recordUnitStart(db, "note", T("03:00"));
    await expect(recordUnitEnd(db, first, unit({ unitId: "" }), { limit: null }, T("03:00"))).resolves.toBeNull();
    expect(await rowsOf(db, "note")).toHaveLength(0);
    await recordOne(db, "note", unit(), T("03:10"));
    const again = await recordUnitStart(db, "note", T("03:20"));
    await recordUnitEnd(db, again, unit({ unitId: "" }), { limit: null }, T("03:20"));
    const rows = await rowsOf(db, "note");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ finishedAt: T("03:10"), unitCount: 1 });
  });

  it("버킷 행이 아닌 행(summary에 unitsOk 없음 — 0051 이전·회차 모양)과 aborted 행에는 얹지 않는다", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "note", startedAt: T("03:00"), finishedAt: T("03:01"), status: "ok" as const, summary: { deposited: 5 } },
      { job: "enrich", startedAt: T("03:00"), finishedAt: T("03:02"), status: "aborted" as const, unitCount: 1,
        summary: { reason: "runner restarted" } },
    ]);
    await recordOne(db, "note", unit(), T("03:30"));
    await recordOne(db, "enrich", unit(), T("03:30"));
    expect(await rowsOf(db, "note")).toHaveLength(2);
    expect(await rowsOf(db, "enrich")).toHaveLength(2);
  });

  it("단위 도중 죽으면 기동 복구가 열린 버킷 행을 aborted로 닫고, 같은 시간의 다음 단위는 새 행을 연다", async () => {
    const db = await createTestDb();
    await recordOne(db, "note", unit(), T("03:10"));
    await recordUnitStart(db, "note", T("03:20")); // 여기서 프로세스가 죽었다
    expect(await abortUnfinishedRuns(db)).toBe(1);
    await recordOne(db, "note", unit({ unitId: "p2" }), T("03:40"));
    const rows = await rowsOf(db, "note");
    expect(rows.map((r) => r.status)).toEqual(["ok", "aborted"]);
    expect(rows[0]).toMatchObject({ startedAt: T("03:40"), unitCount: 1 });
  });
});

describe("openRound · closeRound — 회차 잡(주기 + judge)은 1회차 = 1행", () => {
  it("열린 회차는 finished_at null — 그 사이 죽으면 기동 복구가 aborted로 닫는다(백오프 재료)", async () => {
    const db = await createTestDb();
    const id = await openRound(db, "curate", T("03:00"));
    const [row] = await rowsOf(db, "curate");
    expect(row).toMatchObject({ id, startedAt: T("03:00"), finishedAt: null, unitCount: 0 });
    expect(await abortUnfinishedRuns(db)).toBe(1);
  });

  it("닫기 — status·unit_count·counters(llm 칸은 러너 값 그대로 — 따로 더하지 않는다, R35)·공급자/모델", async () => {
    const db = await createTestDb();
    const id = await openRound(db, "curate", T("03:00"));
    await closeRound(db, id,
      { status: "ok", unitCount: 3, counters: { merged: 1, calls: 2, llmClaude: 2, llmCodex: 0, llmFallbacks: 0 }, provider: "claude", model: "opus" },
      { limit: null }, T("03:05"));
    const [row] = await rowsOf(db, "curate");
    expect(row).toMatchObject({ finishedAt: T("03:05"), status: "ok", unitCount: 3, provider: "claude", model: "opus" });
    expect(row.summary).toEqual({ merged: 1, calls: 2, llmClaude: 2, llmCodex: 0, llmFallbacks: 0 });
  });

  it("partial·failed는 error를, blocked는 고정 형상 blockedReason·resetAt만(판정 R37)", async () => {
    const db = await createTestDb();
    const reset = T("09:00");
    const s2 = await openRound(db, "s2", T("03:00"));
    await closeRound(db, s2, { status: "partial", unitCount: 40, counters: { done: 40 }, error: "S2 429" }, { limit: null }, T("03:30"));
    const cwc = await openRound(db, "cwc", T("03:00"));
    await closeRound(db, cwc, { status: "failed", unitCount: 0, counters: {}, error: "boom" }, { limit: null }, T("03:01"));
    const cur = await openRound(db, "curate", T("03:00"));
    await closeRound(db, cur,
      { status: "blocked", unitCount: 0, counters: {}, provider: "claude", error: "한도(claude · 재설정 …)" },
      { limit: { provider: "claude", resetAt: reset } }, T("03:02"));
    expect((await rowsOf(db, "s2"))[0]).toMatchObject({ status: "partial", unitCount: 40, summary: { done: 40, error: "S2 429" } });
    expect((await rowsOf(db, "cwc"))[0]).toMatchObject({ status: "failed", summary: { error: "boom" } });
    const [c] = await rowsOf(db, "curate");
    expect(c).toMatchObject({ status: "blocked", provider: "claude" });
    expect(c.summary).toEqual({ blockedReason: "limit:claude", resetAt: reset.toISOString() });
  });

  // 2026-10-19 B4 — 공급자 아닌 막힘(임베딩 서버 Ollama 연결 안 됨): limit 없이도 blocked로 닫는다(배선 고장이 아니다) — 고정 어휘
  // blockedReason "embed:ollama" + 사유 error, 한도 형상(resetAt)은 없다(화면의 공급자 정지 추정 재료가 아니다).
  it("blocker embed의 blocked는 limit 없이 닫힌다 — blockedReason embed:ollama · error 사유 · resetAt 없음", async () => {
    const db = await createTestDb();
    const cur = await openRound(db, "curate", T("08:10"));
    await closeRound(db, cur,
      { status: "blocked", unitCount: 0, counters: { called: 0 }, blocker: "embed", error: "임베딩 서버(Ollama) 연결 안 됨 — fetch failed" },
      { limit: null }, T("08:10"));
    const [c] = await rowsOf(db, "curate");
    expect(c).toMatchObject({ status: "blocked" });
    expect(c.summary).toEqual({ called: 0, blockedReason: "embed:ollama", error: "임베딩 서버(Ollama) 연결 안 됨 — fetch failed" });
  });

  it("blocker paused의 blocked 회차도 limit 없이 닫힌다 — 사유 error만 · 한도 요약 칸(blockedReason·resetAt) 없음", async () => {
    const db = await createTestDb();
    const cur = await openRound(db, "curate", T("08:20"));
    await closeRound(db, cur,
      { status: "blocked", unitCount: 0, counters: { called: 0 }, blocker: "paused", error: "개념 목록 정리 — 쓸 공급자가 정지 중이다(codex ~…)" },
      { limit: null }, T("08:20"));
    const [c] = await rowsOf(db, "curate");
    expect(c).toMatchObject({ status: "blocked", provider: null });
    expect(c.summary).toEqual({ called: 0, error: "개념 목록 정리 — 쓸 공급자가 정지 중이다(codex ~…)" });
  });

  // embed-fix — ok 회차가 격리해 넘긴 실패(큐레이션 임베딩 건너뜀)는 error가 아니라 lastError다: error는 "행 전체가
  // 예외로 끝났다"는 키라 ok 행에 실리면 이력이 "오류:"로 읽힌다(버킷 행의 단위 실패 사유와 같은 칸).
  it("ok 회차의 격리된 실패 사유는 lastError — error 키는 없다(300자 절단)", async () => {
    const db = await createTestDb();
    const id = await openRound(db, "curate", T("03:00"));
    await closeRound(db, id,
      { status: "ok", unitCount: 0, counters: { embedFailed: 1 }, lastError: `개념 Fine-tuning: ${"x".repeat(400)}` },
      { limit: null }, T("03:05"));
    const [row] = await rowsOf(db, "curate");
    expect(row.status).toBe("ok");
    expect(row.summary).not.toHaveProperty("error");
    expect(row.summary).toMatchObject({ embedFailed: 1 });
    const lastError = (row.summary as { lastError?: unknown }).lastError;
    expect(typeof lastError === "string" && lastError.startsWith("개념 Fine-tuning: ")).toBe(true);
    expect((lastError as string).length).toBe(300);
  });
});

describe("llmCallsOf · todayLlmCalls — '오늘 호출'의 한 정의(판정 R35 — 데몬 시드·화면 공용)", () => {
  it("llmCallsOf — llmClaude+llmCodex(숫자 칸만 · 폴백 수는 답한 공급자 칸의 부분집합이라 안 더한다)", () => {
    expect(llmCallsOf({ llmClaude: 2, llmCodex: 1, llmFallbacks: 1, deposited: 9 })).toBe(3);
    expect(llmCallsOf({ llmClaude: "2", reason: "runner restarted" })).toBe(0);
    expect(llmCallsOf({})).toBe(0);
  });

  it("로컬 자정 이후 시작한 공급자 잡 행만 — 어제 행·공급자를 안 쓰는 잡 행은 빼고, 열린 행도 센다", async () => {
    const db = await createTestDb();
    const NON_PROVIDER = JOB_IDS.find((id) => !JOB_META[id].usesProvider)!;
    await db.insert(jobRuns).values([
      { job: "note", startedAt: T("02:00"), finishedAt: T("02:10"), status: "ok" as const, unitCount: 2,
        summary: { llmClaude: 2, llmCodex: 1, llmFallbacks: 1, unitsOk: 2 } },
      { job: "curate", status: "ok", startedAt: T("01:00"), summary: { llmClaude: 1 } }, // 열린 회차
      { job: "note", startedAt: new Date("2026-09-22T22:00:00Z"), finishedAt: new Date("2026-09-22T22:10:00Z"),
         status: "ok" as const, unitCount: 1, summary: { llmClaude: 9 } }, // 어제 22시
      { job: NON_PROVIDER, startedAt: T("02:30"), finishedAt: T("02:31"), status: "ok" as const,
        summary: { llmClaude: 5 } }, // 방어 — 공급자 잡이 아니면 칸이 있어도 안 센다
    ]);
    expect(await todayLlmCalls(db, T("03:00"))).toBe(4);
  });
});
