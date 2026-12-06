/** §10 job_runs 읽기 계층 — 최근 이력·잡별 마지막 성공 로더·실패 연속 셈·기동 복구(쓰기는 src/jobs/run-record.ts). */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
// summarizeRun 트립와이어는 실행 구조 Task 8에서 tests/jobs/summary.test.ts로 옮겼다(잡별 표로 다시 씀).
import { recentRuns, lastFreshBySource, failureStreakOf, formatRunError, abortUnfinishedRuns, ABORTED_RUN_SUMMARY } from "@/ops/job-runs";
import { jobRuns } from "@/db/schema";
import { eq } from "drizzle-orm";

/**
 * 마지막 성공 이후의 연속 실패(수정 라운드 1 M1) — 잡 백오프(src/jobs/backoff.ts)의 입력. 순수라 표로 못박는다.
 * 입력은 startedAt 내림차순(src/jobs/state.ts loadRunFacts의 쿼리가 그렇게 준다).
 */
describe("failureStreakOf", () => {
  const at = (h: number) => new Date(`2026-09-20T${String(h).padStart(2, "0")}:00:00Z`);
  const run = (h: number, status: "ok" | "failed" | "blocked" | "aborted") =>
    ({ startedAt: at(h), finishedAt: at(h), status });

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

describe("recentRuns", () => {
  /**
   * ⚠ 시각을 손으로 못박는다 — `startedAt`의 `defaultNow()`에 맡기면 흔들린다.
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
      { job: "cwc", startedAt: new Date("2026-08-01T00:00:00Z"), status: "ok", summary: { n: 1 } },
      { job: "s2", startedAt: new Date("2026-08-01T01:00:00Z"), status: "ok", summary: { n: 2 } },
      { job: "rebuild", startedAt: new Date("2026-08-01T02:00:00Z"), status: "ok", summary: { n: 3 } },
    ]);
    const rows = await recentRuns(db, 2);
    expect(rows.length).toBe(2);
    expect(rows[0].job).toBe("rebuild"); // 마지막이 먼저
    expect(rows[1].job).toBe("s2");
  });

  it("job을 주면 그 잡의 회차만(이력 표 잡 필터 · 표 로더의 잡별 최근 N — 실행 구조 Task 8)", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "verify.author", startedAt: new Date("2026-09-23T00:00:00Z"), status: "ok", unitCount: 2 },
      { job: "cwc", startedAt: new Date("2026-09-23T01:00:00Z"), status: "ok" },
      { job: "verify.author", startedAt: new Date("2026-09-23T02:00:00Z"), status: "failed" },
    ]);
    const rows = await recentRuns(db, 10, "verify.author");
    expect(rows.map((r) => r.startedAt.toISOString())).toEqual(["2026-09-23T02:00:00.000Z", "2026-09-23T00:00:00.000Z"]);
    expect((await recentRuns(db, 10)).length).toBe(3); // 필터 없음 = 전 잡(기존 동작)
  });
});

describe("lastFreshBySource", () => {
  it("소스별 마지막 신선 회차(종결된 ok ∪ partial)의 startedAt만 — 실패·진행 중은 신선도에 안 잡힌다(audit A35)", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "cwc", status: "ok" as const, finishedAt: new Date() },
      // s2는 실패 → 신선도에 반영 안 됨
      { job: "s2", status: "failed" as const, finishedAt: new Date(), summary: { error: "x" } },
      // github는 partial(수확이 한 걸음 나아갔다) → 신선도에 잡힌다
      { job: "github", status: "partial" as const, finishedAt: new Date() },
      // authors는 진행 중(구 ok=true 잔존) → 잡히지 않는다
      { job: "authors", status: "ok" as const, finishedAt: null },
    ]);
    const map = await lastFreshBySource(db);
    expect(map.cwc?.status).toBe("ok");
    expect(map.s2).toBeUndefined();
    expect(map.github?.status).toBe("partial");
    expect(map.authors).toBeUndefined();
  });

  it("같은 소스 여러 성공이면 가장 최근 것", async () => {
    const db = await createTestDb();
    const t1 = new Date("2026-09-20T00:00:00Z");
    const t2 = new Date("2026-09-21T00:00:00Z");
    await db.insert(jobRuns).values([
      { job: "conferences", status: "ok" as const, startedAt: t1, finishedAt: t1 },
      { job: "conferences", status: "ok" as const, startedAt: t2, finishedAt: t2 },
    ]);
    const map = await lastFreshBySource(db);
    expect(map.conferences).toEqual({ at: t2, status: "ok" });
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

  // 2026-11-27 스포트라이트 회차 실패: DB 오류(drizzle)의 message는 "Failed query: <SQL 전문>\nparams: …"라 300자가 SQL로 차고,
  // 진짜 사유(드라이버 "Max number of parameters (65534) exceeded")는 cause에만 있어 기록에서 잘렸다 — 원인을 앞에 싣는다.
  it("DB 오류는 cause의 사유를 앞에 싣는다 — SQL 전문이 300자를 다 차지해도 왜 실패했는지 남는다", () => {
    const sqlText = `Failed query: insert into "spotlight_cards" (${'"c", '.repeat(80)}"updated_at") values (default, $1, $2)\nparams: a,b`;
    const e = new Error(sqlText, { cause: new Error("Max number of parameters (65534) exceeded") });
    const out = formatRunError(e);
    expect(out.startsWith("Max number of parameters (65534) exceeded — Failed query: insert into")).toBe(true);
    expect(out).toHaveLength(300);
  });

  it("cause의 사유가 이미 message에 있으면 두 번 싣지 않는다 · 빈 cause는 무시", () => {
    expect(formatRunError(new Error("timeout: connect", { cause: new Error("timeout") }))).toBe("timeout: connect");
    expect(formatRunError(new Error("boom", { cause: new Error("") }))).toBe("boom");
  });

  it("300자에서 자른다 — 로그 한 줄이 stderr 전문으로 밀리지 않게", () => {
    const e = Object.assign(new Error("x"), { stderr: "y".repeat(500) });
    expect(formatRunError(e)).toHaveLength(300);
  });
});

// 2026-10-19 잡 실패 조사 B1 — 10-16~17 codex·claude가 2~3초 만에 stderr 없이 죽었는데 사유가 "Command failed: <명령줄>"뿐이었다.
// execFileSync 예외의 실제 형상(Node checkExecSyncError): message = "Command failed: <명령줄>" + (stderr가 있으면 "\n" + stderr),
// 그리고 status·signal·stdout·stderr 칸(+ 시간 초과면 killed 대신 signal SIGTERM·error.code ETIMEDOUT).
describe("formatRunError — 실행 실패의 종료 정보(B1)", () => {
  const CMD = `"C:\\Program Files\\WindowsApps\\OpenAI.Codex_1.0\\app\\resources\\codex.exe" exec --skip-git-repo-check -c model_reasoning_effort="high" -o C:\\Users\\x\\AppData\\Local\\Temp\\ah-llm-1.md -`;
  const execError = (over: Record<string, unknown>, stderr = "") =>
    Object.assign(new Error(`Command failed: ${CMD}${stderr ? `\n${stderr}` : ""}`), { status: null, signal: null, stdout: "", stderr, ...over });

  it("stderr 있음 — 명령줄 대신 실행 파일 이름 · exit 코드 · stderr(두 번 싣지 않는다)", () => {
    const s = formatRunError(execError({ status: 1 }, "Error: unexpected argument '--foo'\n"));
    expect(s).toBe("Command failed: codex.exe · exit 1 — Error: unexpected argument '--foo'");
    expect(s).not.toContain("WindowsApps");
  });

  it("stderr 없음 + exit 1 — stdout 꼬리를 싣는다(무엇이 찍혔는지가 유일한 단서)", () => {
    const s = formatRunError(execError({ status: 1, stdout: `${"배너 ".repeat(200)}\nauth expired\n` }));
    expect(s.startsWith("Command failed: codex.exe · exit 1 · stdout: …")).toBe(true);
    expect(s.endsWith("auth expired")).toBe(true);
    expect(s.length).toBeLessThanOrEqual(300);
  });

  // 호출 종류 설계 §8 — codex는 `--json`으로 불러 실패를 stdout 사건 줄로 말한다. 사유는 error · turn.failed 사건의 글이다: stderr 배너나 JSON 꼬리가 사유 자리에 서면
  // 단위 오류 · 실행 이력에 `{"type":"turn.failed",…}` 조각이 실리거나 진짜 사유가 잘려 나간다.
  describe("stdout이 codex 사건 줄일 때 — 오류 사건의 글이 사유다", () => {
    const ev = (type: string, rest: Record<string, unknown> = {}) => JSON.stringify({ type, ...rest });
    const failed = (message: string) => [
      ev("thread.started", { thread_id: "t" }), ev("turn.started"), ev("item.completed", { item: { id: "m", type: "agent_message", text: "답 일부" } }),
      ev("error", { message }), ev("turn.failed", { error: { message } }),
    ].join("\n");

    it("stderr 없음 — turn.failed 사건의 글을 싣는다(JSON 꼬리가 아니라) · error와 turn.failed가 되풀이한 같은 글은 한 번만", () => {
      const s = formatRunError(execError({ status: 1, stdout: failed("stream disconnected before completion") }));
      expect(s).toBe("Command failed: codex.exe · exit 1 — stream disconnected before completion");
      expect(s).not.toContain('{"type"');
    });

    it("사건의 글이 stderr보다 먼저다 — stderr에 배너만 있어도 사유는 사건의 글(배너는 사유가 아니다)", () => {
      const s = formatRunError(execError({ status: 1, stdout: ev("turn.failed", { error: { message: "You've hit your usage limit" } }) }, "Reading prompt from stdin...\nWARNING: banner"));
      expect(s).toBe("Command failed: codex.exe · exit 1 — You've hit your usage limit");
      expect(s).not.toContain("banner");
    });

    it("오류 사건이 서로 다르면 차례대로 · 한 줄로 잇는다 · 300자 상한 안에서 뒤쪽(마지막 사유)이 남는다", () => {
      const two = formatRunError(execError({ status: 1, stdout: [ev("error", { message: "Reconnecting... 1/5" }), ev("turn.failed", { error: { message: "quota exceeded" } })].join("\n") }));
      expect(two).toBe("Command failed: codex.exe · exit 1 — Reconnecting... 1/5 | quota exceeded");
      const long = formatRunError(execError({ status: 1, stdout: ev("error", { message: `${"앞 사유 ".repeat(100)}마지막 사유` }) }));
      expect(long.length).toBeLessThanOrEqual(300);
      expect(long.endsWith("마지막 사유")).toBe(true);
    });

    it("오류 사건이 없으면 종전대로 — stderr가 있으면 stderr · 없으면 stdout 꼬리(답만 있는 사건 줄도 꼬리)", () => {
      const noError = [ev("thread.started", { thread_id: "t" }), ev("item.completed", { item: { id: "m", type: "agent_message", text: "답 일부" } })].join("\n");
      expect(formatRunError(execError({ status: 1, stdout: noError }, "Error: unexpected argument '--foo'\n"))).toBe("Command failed: codex.exe · exit 1 — Error: unexpected argument '--foo'");
      const tail = formatRunError(execError({ status: 1, stdout: noError }));
      expect(tail.startsWith("Command failed: codex.exe · exit 1 · stdout: ")).toBe(true);
      expect(tail).toContain("agent_message");
    });

    it("사건 줄이 아닌 JSON(claude 오류 봉투)은 오류 글로 읽지 않는다 — 종전 그대로 stdout 꼬리", () => {
      const envelope = JSON.stringify({ type: "result", is_error: true, result: "boom" });
      const s = formatRunError(execError({ status: 1, stdout: envelope }));
      expect(s).toBe(`Command failed: codex.exe · exit 1 · stdout: ${envelope}`);
    });
  });

  it("killed + signal — 시간 초과·강제 종료는 신호로 말한다 · 출력이 없으면 머리만", () => {
    const s = formatRunError(execError({ status: null, signal: "SIGTERM", killed: true, code: "ETIMEDOUT" }));
    expect(s).toBe("Command failed: codex.exe · exit SIGTERM(killed)");
  });

  it("claude.cmd(셸 경유 한 문자열) · 경로 없는 이름 · 종료 칸 없는 예외는 종전 그대로", () => {
    expect(formatRunError(Object.assign(new Error("Command failed: claude.cmd -p --output-format json"), { status: 2, signal: null, stdout: "", stderr: "" })))
      .toBe("Command failed: claude.cmd · exit 2");
    expect(formatRunError(new Error("boom"))).toBe("boom");
  });
});

// T9 — 기동 복구(D11·스펙 §7.3). 상주 데몬은 강제 종료를 전제로 산다(RestartCount 999): 살아 있던
// 회차 행은 finished_at null로 남고, 다음 기동이 그것을 'aborted'로 정직하게 닫는다. 실패(failed)와
// 갈라 두는 이유는 뜻이 다르기 때문이다 — 실패는 러너가 본 사실이고, aborted는 아무도 못 본 사실이다.
describe("abortUnfinishedRuns — 좌초 회차 종결", () => {
  it("finishedAt null 행을 aborted·사유 요약으로 닫고 건수를 돌려준다", async () => {
    const db = await createTestDb();
    const [stale] = await db.insert(jobRuns).values({ job: "notes", status: "ok" }).returning();
    const [done] = await db
      .insert(jobRuns)
      .values({ job: "notes", status: "ok", finishedAt: new Date(), summary: { done: 3 } })
      .returning();

    expect(await abortUnfinishedRuns(db)).toBe(1);

    const [a] = await db.select().from(jobRuns).where(eq(jobRuns.id, stale.id));
    expect(a.status).toBe("aborted");
    expect(a.finishedAt).not.toBeNull();
    expect(a.summary).toEqual(ABORTED_RUN_SUMMARY);
    expect(ABORTED_RUN_SUMMARY).toEqual({ reason: "runner restarted" });

    // 이미 닫힌 행은 건드리지 않는다 — 과거 이력을 기동이 덧칠하면 /status가 거짓말한다.
    const [d] = await db.select().from(jobRuns).where(eq(jobRuns.id, done.id));
    expect(d.status).toBe("ok");
    expect(d.summary).toEqual({ done: 3 });
  });

  it("요약은 덮지 않고 병합한다 — 단위 도중 죽은 버킷 행의 앞 단위 집계·LLM 호출 수가 남는다(실행 구조 Task 8 판정 a)", async () => {
    const db = await createTestDb();
    const bucket = { doneA: 2, llmClaude: 4, llmCodex: 0, unitsOk: 2, unitsFailed: 0, unitsBlocked: 0, lastUnitId: "p2" };
    const [open] = await db.insert(jobRuns).values({ job: "note", status: "ok", summary: bucket, unitCount: 2 }).returning();
    expect(await abortUnfinishedRuns(db)).toBe(1);
    const [a] = await db.select().from(jobRuns).where(eq(jobRuns.id, open.id));
    expect(a.status).toBe("aborted");
    expect(a.summary).toEqual({ ...bucket, ...ABORTED_RUN_SUMMARY });
  });

  it("미완 행이 없으면 0(기동이 조용하다)", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values({ job: "notes", status: "ok", finishedAt: new Date() });
    expect(await abortUnfinishedRuns(db)).toBe(0);
  });

  it("잡 종류를 가리지 않는다(weekly 미완 행도 닫는다)", async () => {
    // 은퇴한 잡 이름의 과거 미완 행도 같은 규칙으로 닫는다(잠금이 데몬 한 프로세스를 보증 — 기동 시점의 미완 행은 전부 좌초).
    const db = await createTestDb();
    await db.insert(jobRuns).values({ job: "weekly", status: "ok" });
    await db.insert(jobRuns).values({ job: "notes", status: "ok" });
    expect(await abortUnfinishedRuns(db)).toBe(2);
  });
});
