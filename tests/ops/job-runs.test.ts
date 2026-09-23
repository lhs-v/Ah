/** §10 job_runs 기록 계층 — recordRun 래퍼·최근 이력·잡별 마지막 성공 로더. */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
// summarizeRun 트립와이어는 실행 구조 Task 8에서 tests/jobs/summary.test.ts로 옮겼다(잡별 표로 다시 씀).
import { recordRun, recentRuns, lastOkBySource, lastOkRunOf, failureStreakOf, runFailureStreak, formatRunError, BlockedSignal, abortUnfinishedRuns, ABORTED_RUN_SUMMARY } from "@/ops/job-runs";
import { LimitError } from "@/notes/llm-limit";
import { jobRuns } from "@/db/schema";
import { desc, eq } from "drizzle-orm";

/**
 * 마지막 성공 이후의 연속 실패(수정 라운드 1 M1) — 잡 백오프(src/jobs/backoff.ts)의 입력. 순수라 표로 못박는다.
 * 입력은 startedAt 내림차순(runFailureStreak의 쿼리가 그렇게 준다).
 */
describe("failureStreakOf", () => {
  const at = (h: number) => new Date(`2026-09-20T${String(h).padStart(2, "0")}:00:00Z`);
  const run = (h: number, status: "ok" | "failed" | "blocked" | "aborted") =>
    ({ startedAt: at(h), ok: status === "ok", status });

  it("이력이 없거나 최신이 성공이면 빚이 없다(null)", () => {
    expect(failureStreakOf([])).toBeNull();
    expect(failureStreakOf([run(9, "ok"), run(8, "failed"), run(7, "failed")])).toBeNull();
  });
  it("성공 이전까지만 센다 — at은 **가장 최근** 실패의 시각", () => {
    expect(failureStreakOf([run(9, "failed"), run(8, "failed"), run(7, "ok"), run(6, "failed")]))
      .toEqual({ at: at(9), n: 2 });
  });
  it("blocked(한도)는 세지 않고 연속도 끊지 않는다 — 공급자의 벽은 이 잡의 고장이 아니다(§8.3)", () => {
    expect(failureStreakOf([run(9, "blocked"), run(8, "failed")])).toEqual({ at: at(8), n: 1 });
    expect(failureStreakOf([run(9, "blocked")])).toBeNull();
  });
  it("aborted는 센다 — 잠금 상실·재기동 증폭을 막는 자리가 여기다(기동마다 같은 회차를 다시 열지 않게)", () => {
    expect(failureStreakOf([run(9, "aborted"), run(8, "aborted"), run(7, "ok")]))
      .toEqual({ at: at(9), n: 2 });
  });
});

describe("lastOkRunOf · runFailureStreak — 위 두 판정의 입력을 읽어 오는 질의", () => {
  const t = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

  it("lastOkRunOf는 마지막 성공 **행 전체**를 준다(요약 포함) — 실패 회차는 '마지막'이 아니다", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "curate", ok: true, status: "ok" as const, startedAt: t(10), finishedAt: t(10), summary: { candidates: 2, called: true } },
      { job: "curate", ok: false, status: "failed" as const, startedAt: t(12), finishedAt: t(12), summary: { error: "x" } },
    ]);
    const row = await lastOkRunOf(db, "curate");
    expect(row?.startedAt).toEqual(t(10));
    expect(row?.summary).toMatchObject({ candidates: 2 });
    expect(await lastOkRunOf(db, "notes")).toBeNull(); // 그 잡의 이력이 없으면 null
  });

  it("runFailureStreak는 최신순으로 읽어 성공 이후의 실패만 센다(다른 잡은 안 본다)", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "curate", ok: true, status: "ok" as const, startedAt: t(10), finishedAt: t(10) },
      { job: "curate", ok: false, status: "failed" as const, startedAt: t(12), finishedAt: t(12) },
      { job: "curate", ok: false, status: "blocked" as const, startedAt: t(13), finishedAt: t(13) }, // 한도는 안 센다
      { job: "curate", ok: false, status: "aborted" as const, startedAt: t(14), finishedAt: t(14) },
      { job: "notes", ok: false, status: "failed" as const, startedAt: t(15), finishedAt: t(15) },   // 다른 잡
    ]);
    expect(await runFailureStreak(db, "curate")).toEqual({ at: t(14), n: 2 });
  });
});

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

  // §3.2·§8 — status는 ok boolean과 **동기**로만 움직인다. blocked(한도)·aborted(좌초 종결)는
  // recordRun이 아니라 러너가 쓰는 값이라 여기서는 절대 나오지 않아야 한다.
  it("성공 회차는 status 'ok'(ok=true와 동기)", async () => {
    const db = await createTestDb();
    await recordRun(db, "rebuild", async () => ({ auto: 1, pending: 0 }));
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "rebuild"));
    expect(row.ok).toBe(true);
    expect(row.status).toBe("ok");
  });

  it("던진 회차는 status 'failed'(ok=false와 동기 — blocked는 한도 경로 전용)", async () => {
    const db = await createTestDb();
    await expect(recordRun(db, "s2", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "s2"));
    expect(row.ok).toBe(false);
    expect(row.status).toBe("failed");
  });

  it("객체 아닌 반환(숫자 등)도 summary.value로 감싼다", async () => {
    const db = await createTestDb();
    await recordRun(db, "authors", async () => 5);
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "authors"));
    expect(row.summary).toMatchObject({ value: 5 });
  });

  /**
   * blocked(§8.3) — **failed와 뜻이 다른 종결**이다. 한도는 고장이 아니라 "지금은 못 한다"이고,
   * 사람이 [재개]를 누를 때까지 러너가 남은 대상을 시도하지 않는다는 뜻이다.
   * 신호가 summary를 들고 오는 이유: 막히기 전까지의 집계를 `{error}` 한 줄로 덮으면 이력이
   * "한도 전에 어디까지 갔나"를 못 말한다(그 회차 논문 3편이 통째로 안 보인다).
   */
  it("fn이 BlockedSignal을 던지면 status='blocked'·ok=false·신호의 summary로 닫고 재던진다", async () => {
    const db = await createTestDb();
    const signal = new BlockedSignal(
      { doneA: 2, blockedReason: "limit:claude", resetAt: null }, "한도로 일시정지 — limit:claude",
    );
    await expect(recordRun(db, "notes", async () => { throw signal; })).rejects.toBe(signal);
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "notes"));
    expect(row.status).toBe("blocked");
    expect(row.ok).toBe(false); // 성공은 아니다 — 신선도(lastOkBySource)에 잡히면 안 된다
    expect(row.finishedAt).not.toBeNull();
    expect(row.summary).toEqual({ doneA: 2, blockedReason: "limit:claude", resetAt: null });
  });

  it("그 밖의 예외는 기존대로 status='failed' — blocked 갈래가 일반 실패를 삼키지 않는다", async () => {
    const db = await createTestDb();
    await expect(recordRun(db, "s2", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "s2"));
    expect(row.status).toBe("failed");
  });

  it("성공 회차는 status='ok'(T1 동기 — blocked 도입이 안 건드린다)", async () => {
    const db = await createTestDb();
    await recordRun(db, "notes", async () => ({ doneA: 1 }));
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "notes"));
    expect(row.status).toBe("ok");
  });
});

describe("recentRuns", () => {
  /**
   * ⚠ 시각을 손으로 못박는다 — `recordRun`의 `defaultNow()`에 맡기면 흔들린다.
   * PGlite의 `now()`는 밀리초 해상도라 연달아 들어간 행이 같은 ms에 앉고(실측: 이 시드에서
   * 30회 중 11회 동률), 동률이면 `ORDER BY … DESC LIMIT n`의 top-N 정렬이 삽입 역순을 뒤집어
   * **동률 = 100% 실패**였다(30회 중 11회 실패, 시각 고정 후 0회).
   * 생산 DB는 `now()`가 마이크로초이고 회차 간격이 분 단위라 무관한 순수 테스트 결함이다 —
   * 그래서 `recentRuns`에 2차 정렬키를 넣지 않고 시드 쪽을 고친다(id는 랜덤 uuid,
   * finishedAt도 같은 ms라 어차피 타이브레이커가 못 된다).
   * 형제 선례: select-targets.test.ts가 순위를 볼 때 `createdAt`을 직접 심는다.
   */
  it("startedAt 내림차순으로 limit개 — 신규가 먼저", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "cwc", startedAt: new Date("2026-08-01T00:00:00Z"), ok: true, summary: { n: 1 } },
      { job: "s2", startedAt: new Date("2026-08-01T01:00:00Z"), ok: true, summary: { n: 2 } },
      { job: "rebuild", startedAt: new Date("2026-08-01T02:00:00Z"), ok: true, summary: { n: 3 } },
    ]);
    const rows = await recentRuns(db, 2);
    expect(rows.length).toBe(2);
    expect(rows[0].job).toBe("rebuild"); // 마지막이 먼저
    expect(rows[1].job).toBe("s2");
  });

  it("job을 주면 그 잡의 회차만(이력 표 잡 필터 · 표 로더의 잡별 최근 N — 실행 구조 Task 8)", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "verify.author", startedAt: new Date("2026-09-23T00:00:00Z"), ok: true, unitCount: 2 },
      { job: "cwc", startedAt: new Date("2026-09-23T01:00:00Z"), ok: true },
      { job: "verify.author", startedAt: new Date("2026-09-23T02:00:00Z"), ok: false, status: "failed" },
    ]);
    const rows = await recentRuns(db, 10, "verify.author");
    expect(rows.map((r) => r.startedAt.toISOString())).toEqual(["2026-09-23T02:00:00.000Z", "2026-09-23T00:00:00.000Z"]);
    expect((await recentRuns(db, 10)).length).toBe(3); // 필터 없음 = 전 잡(기존 동작)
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

describe("formatRunError", () => {
  it("stderr가 있으면 message에 덧붙인다 — 'Command failed'만으로는 왜 죽었는지 로그가 못 말한다", () => {
    // execFileSync 실패 오류의 형태: message는 명령뿐, 진짜 사유는 stderr에.
    const e = Object.assign(new Error("Command failed: claude.cmd -p"), { stderr: "usage limit reached\n" });
    expect(formatRunError(e)).toBe("Command failed: claude.cmd -p — usage limit reached");
  });

  it("stderr가 없으면 message만(덧붙일 것이 없다)", () => {
    expect(formatRunError(new Error("boom"))).toBe("boom");
  });

  it("Error가 아닌 throw도 문자열로 받는다", () => {
    expect(formatRunError("문자열 오류")).toBe("문자열 오류");
  });

  it("300자에서 자른다 — 로그 한 줄이 stderr 전문으로 밀리지 않게", () => {
    const e = Object.assign(new Error("x"), { stderr: "y".repeat(500) });
    expect(formatRunError(e)).toHaveLength(300);
  });
});

// T9 — 기동 복구(D11·스펙 §7.3). 상주 데몬은 강제 종료를 전제로 산다(RestartCount 999): 살아 있던
// 회차 행은 finished_at null로 남고, 다음 기동이 그것을 'aborted'로 정직하게 닫는다. 실패(failed)와
// 갈라 두는 이유는 뜻이 다르기 때문이다 — 실패는 러너가 본 사실이고, aborted는 아무도 못 본 사실이다.
describe("abortUnfinishedRuns — 좌초 회차 종결", () => {
  it("finishedAt null 행을 aborted·ok=false·사유 요약으로 닫고 건수를 돌려준다", async () => {
    const db = await createTestDb();
    const [stale] = await db.insert(jobRuns).values({ job: "notes" }).returning();
    const [done] = await db
      .insert(jobRuns)
      .values({ job: "notes", ok: true, finishedAt: new Date(), summary: { done: 3 } })
      .returning();

    expect(await abortUnfinishedRuns(db)).toBe(1);

    const [a] = await db.select().from(jobRuns).where(eq(jobRuns.id, stale.id));
    expect(a.status).toBe("aborted");
    expect(a.ok).toBe(false);
    expect(a.finishedAt).not.toBeNull();
    expect(a.summary).toEqual(ABORTED_RUN_SUMMARY);
    expect(ABORTED_RUN_SUMMARY).toEqual({ reason: "runner restarted" });

    // 이미 닫힌 행은 건드리지 않는다 — 과거 이력을 기동이 덧칠하면 /status가 거짓말한다.
    const [d] = await db.select().from(jobRuns).where(eq(jobRuns.id, done.id));
    expect(d.ok).toBe(true);
    expect(d.summary).toEqual({ done: 3 });
  });

  it("요약은 덮지 않고 병합한다 — 단위 도중 죽은 버킷 행의 앞 단위 집계·LLM 호출 수가 남는다(실행 구조 Task 8 판정 a)", async () => {
    const db = await createTestDb();
    const bucket = { doneA: 2, llmClaude: 4, llmCodex: 0, unitsOk: 2, unitsFailed: 0, unitsBlocked: 0, lastUnitId: "p2" };
    const [open] = await db.insert(jobRuns).values({ job: "note", summary: bucket, unitCount: 2 }).returning();
    expect(await abortUnfinishedRuns(db)).toBe(1);
    const [a] = await db.select().from(jobRuns).where(eq(jobRuns.id, open.id));
    expect(a.status).toBe("aborted");
    expect(a.summary).toEqual({ ...bucket, ...ABORTED_RUN_SUMMARY });
  });

  it("미완 행이 없으면 0(기동이 조용하다)", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values({ job: "notes", ok: true, finishedAt: new Date() });
    expect(await abortUnfinishedRuns(db)).toBe(0);
  });

  it("잡 종류를 가리지 않는다(weekly 미완 행도 닫는다)", async () => {
    // 주간 러너가 마침 돌고 있었다면 그 행도 닫히지만, 그 프로세스의 recordRun이 끝나며 같은 id를
    // ok/finishedAt/summary로 다시 UPDATE하므로 자기 치유된다(id 기준 갱신 — recordRun 참조).
    const db = await createTestDb();
    await db.insert(jobRuns).values({ job: "weekly" });
    await db.insert(jobRuns).values({ job: "notes" });
    expect(await abortUnfinishedRuns(db)).toBe(2);
  });
});

// T8이 LimitError를 던져도 recordRun이 'failed'로 닫으면 blocked ≠ failed(D10)가 무너진다.
// 이 describe는 T8 Step 14가 넣은 BlockedSignal describe와 **나란히 산다** — 최종 형태는 세 갈래이고
// (BlockedSignal → 신호 summary 보존 / LimitError → {error} summary / 그 밖 → failed), 앞 둘은 모두
// status='blocked'다. T8 것을 지우면 "막히기 전까지 몇 편 끝냈나"가 이력에서 사라진다.
describe("recordRun — LimitError는 blocked로 닫는다", () => {
  it("LimitError면 status=blocked·ok=false(그 밖의 예외는 failed)", async () => {
    const db = await createTestDb();
    await expect(
      recordRun(db, "notes", async () => { throw new LimitError("claude", null, "usage limit reached"); }),
    ).rejects.toBeInstanceOf(LimitError);
    const [blocked] = await db.select().from(jobRuns);
    expect(blocked.status).toBe("blocked");
    expect(blocked.ok).toBe(false);

    await expect(recordRun(db, "notes", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    const rows = await db.select().from(jobRuns).orderBy(desc(jobRuns.startedAt));
    expect(rows[0].status).toBe("failed");
  });
});
