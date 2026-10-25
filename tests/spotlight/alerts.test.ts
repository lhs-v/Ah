/**
 * 홈 경보 줄(스펙 §6 · SP2 "알아야 할 것은 회전시키지 않는다") — 카드가 아니라 요청 시점의 가벼운 질의.
 * ① pickAlert(순수): 등급(action 먼저) · 같은 등급은 §6 표 순서 · "외 N건".
 * ② loadHomeAlert: 표 5행 각각이 서는가 · 정상이면 null · llm_policy를 만들지 않는다(loadLlmPolicy 금지 — 홈 요청은 쓰지 않는다).
 * ③ 실패 판정 어휘는 /status/jobs 띠(failingJobsView)와 한 벌(status-vocab FAILING_STATUSES).
 * ④ 번들 규율(판정 R33): alerts.ts는 @/jobs/view를 정적 import하지 않는다(view → registry → 러너 전부가 홈 경로에 실린다).
 * 시계는 로컬 생성자로 고정한다 — 표기(fmtAbs·fmtDate)가 로컬 시각이다.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { ingestJobs, jobPolicy, jobRuns, llmPolicy, NOTE_RUNNER_LOCK_KEY, paperRepos, papers } from "@/db/schema";
import { markDaemonStart, markDaemonStop } from "@/jobs/heartbeat";
import { pauseProvider } from "@/jobs/policy";
import { FAILING_STATUSES } from "@/jobs/status-vocab";
import { ALERT_LABEL, loadHomeAlert, pickAlert, type HomeAlert } from "@/spotlight/alerts";
import { resetCoverageCache } from "@/jobs/coverage";

const NOW = new Date(2026, 9, 2, 10, 0); // 로컬 2026-10-02 10:00
const at = (mo: number, d: number, h: number, mi = 0) => new Date(2026, mo - 1, d, h, mi);
const lock = (db: TestDb) => db.execute(sql`select pg_try_advisory_lock(${sql.raw(String(NOTE_RUNNER_LOCK_KEY))})`);
/** 정상 데몬 — 잠금 + 방금 찍은 맥박. 다른 이상만 보려는 테스트의 바탕. */
async function healthy(db: TestDb) {
  await lock(db);
  await markDaemonStart(db, new Date(NOW.getTime() - 10_000));
}
const a = (severity: HomeAlert["severity"], label: string, text = label): Omit<HomeAlert, "more"> => ({ severity, label, text, href: "/x" });

describe("실패 판정 어휘 한 벌", () => {
  it("FAILING_STATUSES = failed·aborted, /status/jobs 띠(labels.ts)도 이것을 import한다", () => {
    expect([...FAILING_STATUSES]).toEqual(["failed", "aborted"]);
    const labels = fs.readFileSync(path.join(process.cwd(), "src/app/status/jobs/labels.ts"), "utf8");
    expect(labels).toMatch(/import \{[^}]*FAILING_STATUSES[^}]*\} from "@\/jobs\/status-vocab"/);
    expect(labels).not.toContain("const FAILING_STATUSES");
  });
});

describe("번들 규율(R33)", () => {
  it("alerts.ts는 @/jobs/view를 정적 import하지 않는다 — loadHomeAlert 안의 동적 import로만", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/spotlight/alerts.ts"), "utf8");
    expect(src).not.toMatch(/^import [^;]*from "@\/jobs\/view"/m);
    expect(src).toContain('await import("@/jobs/view")');
  });
  it("@/jobs/coverage도 값으로는 동적 import로만(수확기 대상 함수 @/ingest/* 가 홈 경로에 실리지 않게 — type import는 지워진다)", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/spotlight/alerts.ts"), "utf8");
    expect(src).not.toMatch(/^import (?!type )[^;]*from "@\/jobs\/coverage"/m);
    expect(src).toContain('await import("@/jobs/coverage")');
  });
});

describe("pickAlert(순수)", () => {
  it("없으면 null · 한 건이면 more 0", () => {
    expect(pickAlert([])).toBeNull();
    expect(pickAlert([a("info", ALERT_LABEL.info)])).toEqual({ ...a("info", ALERT_LABEL.info), more: 0 });
  });
  it("action이 info보다 먼저 — 입력 순서와 무관", () => {
    const r = pickAlert([a("info", ALERT_LABEL.info), a("action", ALERT_LABEL.ingestFailed)]);
    expect(r).toMatchObject({ severity: "action", label: ALERT_LABEL.ingestFailed, more: 1 });
  });
  it("같은 action은 §6 표 순서(데몬 정지 → 실패 중 → 수집 실패) · 같은 낱말끼리는 입력 순서", () => {
    const found = [
      a("action", ALERT_LABEL.ingestFailed),
      a("action", ALERT_LABEL.failing, "B"),
      a("action", ALERT_LABEL.failing, "A"),
      a("action", ALERT_LABEL.daemonDown),
    ];
    expect(pickAlert(found)).toMatchObject({ label: ALERT_LABEL.daemonDown, more: 3 });
    expect(pickAlert(found.slice(0, 3))).toMatchObject({ label: ALERT_LABEL.failing, text: "B", more: 2 });
  });
  it("info끼리는 입력 순서(틱 지연이 한도 정지보다 앞 — 로더가 표 순서로 넣는다)", () => {
    expect(pickAlert([a("info", ALERT_LABEL.info, "틱"), a("info", ALERT_LABEL.info, "한도")])).toMatchObject({ text: "틱", more: 1 });
  });
  it("표에 없는 action 낱말도 순서가 결정적 — 표의 낱말 뒤 · info 앞 · 같은 낱말끼리는 입력 순서", () => {
    const found = [a("info", ALERT_LABEL.info, "참고"), a("action", "낯선 등급", "Z"), a("action", "또 낯선 등급", "Y"), a("action", ALERT_LABEL.ingestFailed)];
    expect(pickAlert(found)).toMatchObject({ label: ALERT_LABEL.ingestFailed, more: 3 });
    expect(pickAlert(found.filter((f) => f.label !== ALERT_LABEL.ingestFailed))).toMatchObject({ text: "Z", more: 2 });
    expect(pickAlert(found.filter((f) => f.text !== "Z" && f.label !== ALERT_LABEL.ingestFailed))).toMatchObject({ text: "Y", more: 1 });
    expect(pickAlert([found[0], found[2]])).toMatchObject({ severity: "action", text: "Y", more: 1 });
  });
  it("입력 배열을 바꾸지 않는다", () => {
    const found = [a("info", ALERT_LABEL.info), a("action", ALERT_LABEL.daemonDown)];
    const before = [...found];
    pickAlert(found);
    expect(found).toEqual(before);
  });
});

describe("loadHomeAlert", () => {
  it("빈 DB(데몬 없음) — 데몬 정지 한 건 · 맥박 기록이 없으면 시각을 붙이지 않는다 · llm_policy 행을 만들지 않는다", async () => {
    const db = await createTestDb();
    expect(await loadHomeAlert(db, NOW)).toEqual({
      severity: "action", label: ALERT_LABEL.daemonDown, text: "데몬이 멈춰 있습니다", href: "/status/jobs", more: 0,
    });
    expect(await db.select().from(llmPolicy)).toEqual([]);
    expect(await db.select().from(jobPolicy)).toEqual([]);
  });

  it("정상(잠금 + 새 맥박 + 실패·정지 없음) — null(줄 자체가 없다)", async () => {
    const db = await createTestDb();
    await healthy(db);
    expect(await loadHomeAlert(db, NOW)).toBeNull();
  });

  it("데몬 정지 — 마지막 틱 시각(MM-DD HH:mm) · 종료 사유(정지 기록이 없으면 급정지 — 2026-10-25 후속 5)", async () => {
    const db = await createTestDb();
    await markDaemonStart(db, at(10, 1, 21, 3));
    // 잠금이 없으면 틱이 낡았어도 틱 지연(참고)은 같이 나오지 않는다 — more 0이 그것을 가른다.
    expect(await loadHomeAlert(db, NOW)).toEqual({
      severity: "action", label: ALERT_LABEL.daemonDown, text: "데몬이 멈춰 있습니다 · 마지막 틱 10-01 21:03 · 종료 사유: 기록 없음(급정지)",
      href: "/status/jobs", more: 0,
    });
    await markDaemonStop(db, at(10, 1, 21, 4), "SIGTERM");
    expect((await loadHomeAlert(db, NOW))?.text).toBe("데몬이 멈춰 있습니다 · 마지막 틱 10-01 21:03 · 종료 사유: SIGTERM");
  });

  it("틱 지연(잠금은 있는데 맥박이 90초 넘게 멎음) — 참고 · 경과", async () => {
    const db = await createTestDb();
    await lock(db);
    await markDaemonStart(db, new Date(NOW.getTime() - 4 * 60_000));
    expect(await loadHomeAlert(db, NOW)).toEqual({
      severity: "info", label: ALERT_LABEL.info, text: "데몬 응답이 늦습니다 · 틱 4분 전", href: "/status/jobs", more: 0,
    });
  });

  it("실패 중 — 켜진 잡의 최근 **종결** 회차가 failed·aborted · 마지막 성공 날짜 · JOB_ORDER 순 · 꺼진 잡·회복한 잡·blocked는 아니다", async () => {
    const db = await createTestDb();
    await healthy(db);
    await db.insert(jobPolicy).values({ jobId: "github", enabled: false });
    const done = (h: number) => ({ finishedAt: new Date(at(10, 1, h).getTime() + 60_000) });
    await db.insert(jobRuns).values([
      // curate: 09-26 성공 → 10-01 실패 → 지금 도는 열린 행(미완은 회차 결과가 아니다)
      { job: "curate", status: "ok", startedAt: at(9, 26, 10), finishedAt: at(9, 26, 10, 5) },
      { job: "curate", status: "failed", startedAt: at(10, 1, 10), ...done(10) },
      { job: "curate", status: "partial", startedAt: at(10, 2, 9), finishedAt: null },
      // enrich: 성공 기록 없이 좌초
      { job: "enrich", status: "aborted", startedAt: at(10, 1, 8), ...done(8) },
      // github: 실패지만 꺼 둔 잡
      { job: "github", status: "failed", startedAt: at(10, 1, 7), ...done(7) },
      // cwc: 실패 뒤 회복
      { job: "cwc", status: "failed", startedAt: at(9, 30, 7), finishedAt: at(9, 30, 7, 1) },
      { job: "cwc", status: "ok", startedAt: at(10, 1, 6), ...done(6) },
      // s2: 한도(blocked)는 고장이 아니다
      { job: "s2", status: "blocked", startedAt: at(10, 1, 5), ...done(5) },
      // 은퇴한 이름(judge)의 옛 실패는 켜진 잡이 아니라 세지 않는다
      { job: "judge", status: "failed", startedAt: at(10, 1, 4), ...done(4) },
    ]);
    const r = await loadHomeAlert(db, NOW);
    // JOB_ORDER에서 enrich가 curate보다 앞이다.
    expect(r).toEqual({ severity: "action", label: ALERT_LABEL.failing, text: "절 보강 · 성공 기록 없음", href: "/status/jobs", more: 1 });
    await db.update(jobPolicy).set({ enabled: true }); // github도 켜면 한 건 더
    await db.insert(jobPolicy).values({ jobId: "enrich", enabled: false });
    expect(await loadHomeAlert(db, NOW)).toEqual({
      severity: "action", label: ALERT_LABEL.failing, text: "개념 큐레이션 · 마지막 성공 09-26", href: "/status/jobs", more: 1,
    });
  });

  it("종결된 partial 행은 실패가 아니다(최근 종결 회차가 partial이면 경보 없음)", async () => {
    const db = await createTestDb();
    await healthy(db);
    await db.insert(jobRuns).values([
      { job: "curate", status: "failed", startedAt: at(9, 30, 10), finishedAt: at(9, 30, 10, 5) },
      { job: "curate", status: "partial", startedAt: at(10, 1, 10), finishedAt: at(10, 1, 10, 5) },
    ]);
    expect(await loadHomeAlert(db, NOW)).toBeNull();
  });

  it("마지막 성공 = 종결된 ok 중 가장 최근 — 더 옛 ok·열린 ok 행이 끼어도 흔들리지 않는다", async () => {
    const db = await createTestDb();
    await healthy(db);
    await db.insert(jobRuns).values([
      { job: "curate", status: "ok", startedAt: at(9, 20, 10), finishedAt: at(9, 20, 10, 5) },
      { job: "curate", status: "ok", startedAt: at(9, 26, 10), finishedAt: at(9, 26, 10, 5) },
      { job: "curate", status: "ok", startedAt: at(9, 30, 10), finishedAt: null }, // 열린 ok — 성공이 아니다
      { job: "curate", status: "failed", startedAt: at(10, 1, 10), finishedAt: at(10, 1, 10, 5) },
    ]);
    expect(await loadHomeAlert(db, NOW)).toMatchObject({ text: "개념 큐레이션 · 마지막 성공 09-26", more: 0 });
  });

  it("수집 실패 — 실패한 수집 스텝이 있는 논문 수(스텝 여럿이어도 한 편)", async () => {
    const db = await createTestDb();
    await healthy(db);
    const [p1, p2] = await db.insert(papers).values([{ title: "A" }, { title: "B" }]).returning();
    await db.insert(ingestJobs).values([
      { paperId: p1.id, step: "extract", status: "failed" },
      { paperId: p1.id, step: "embed", status: "failed" },
      { paperId: p2.id, step: "fetch_pdf", status: "failed" },
      { paperId: p2.id, step: "metadata", status: "done" },
    ]);
    expect(await loadHomeAlert(db, NOW)).toEqual({
      severity: "action", label: ALERT_LABEL.ingestFailed, text: "논문 2편", href: "/status", more: 0,
    });
  });

  it("공급자 한도 정지 — 오늘이면 시:분, 아니면 날짜까지 · 지난 시각은 정지가 아니다", async () => {
    const db = await createTestDb();
    await healthy(db);
    await pauseProvider(db, "claude", at(10, 2, 14));
    await pauseProvider(db, "codex", at(10, 3, 9));
    expect(await loadHomeAlert(db, NOW)).toEqual({
      severity: "info", label: ALERT_LABEL.info, text: "claude 한도 정지 · 14:00 자동 재개", href: "/status/jobs", more: 1,
    });
    await pauseProvider(db, "claude", at(10, 2, 9)); // 이미 지났다
    expect(await loadHomeAlert(db, NOW)).toMatchObject({ text: "codex 한도 정지 · 10-03 09:00 자동 재개", more: 0 });
  });

  it("수확 지연 — 목표의 두 배를 넘긴 대상이 2개 이상·1/10 이상이면 참고 한 건 · 1개만이면(영구 실패일 수 있다)·꺼진 잡은 없음", async () => {
    const db = await createTestDb();
    await healthy(db);
    // s2 대상(s2Id 보유) 10편 — 23일 전·21일 전 둘이 2 × 10일을 넘김. arXiv가 없어 cwc 대상은 0, 저장소·저자도 없다.
    await db.insert(papers).values([
      { title: "A", s2Id: "s2-a", s2FetchedAt: at(9, 9, 10) },
      { title: "C", s2Id: "s2-c", s2FetchedAt: at(9, 11, 10) },
      ...Array.from({ length: 8 }, (_, i) => ({ title: `F${i}`, s2Id: `s2-f${i}`, s2FetchedAt: at(10, 1, 10) })),
    ]);
    expect(await loadHomeAlert(db, NOW)).toEqual({
      severity: "info", label: ALERT_LABEL.coverageStale, href: "/status/jobs", more: 0,
      text: "S2 계량 — 논문 2편이 목표 10일의 두 배를 넘김(가장 오래된 것 23일 전)",
    });
    await db.insert(jobPolicy).values({ jobId: "s2", enabled: false });
    expect(await loadHomeAlert(db, NOW)).toBeNull();
    await db.update(jobPolicy).set({ enabled: true });
    await db.update(papers).set({ s2FetchedAt: at(10, 1, 10) }).where(eq(papers.title, "C")); // 하나만 묵음
    resetCoverageCache(); // 커버리지는 5분 캐시라 같은 시계로는 방금 센 값을 돌려준다
    expect(await loadHomeAlert(db, NOW)).toBeNull();
  });

  it("수확 지연 — 수확 기록이 하나도 없는 대상은 지연이 아니다(새 설치·수확 직전에 경보 없음)", async () => {
    const db = await createTestDb();
    await healthy(db);
    await db.insert(papers).values([{ title: "A", s2Id: "s2-a" }, { title: "B", s2Id: "s2-b" }]);
    expect(await loadHomeAlert(db, NOW)).toBeNull();
  });

  it("여러 건 — 가장 심각한 것 + 외 N건(데몬 정지 > 실패 중 > 정지)", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values({ job: "curate", status: "failed", startedAt: at(10, 1, 10), finishedAt: at(10, 1, 10, 1) });
    await pauseProvider(db, "claude", at(10, 2, 14));
    expect(await loadHomeAlert(db, NOW)).toMatchObject({ label: ALERT_LABEL.daemonDown, more: 2 });
  });
});

describe("섹션 격리(M3) — 한 섹션이 던져도 다른 경보는 나온다", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock("@/jobs/view");
    vi.resetModules();
  });
  /** 데몬은 정상, 나머지 세 섹션에 경보를 하나씩 심는다 — 표 하나를 없애면 그 섹션만 던진다. */
  async function seeded() {
    const db = await createTestDb();
    await healthy(db);
    await db.insert(jobRuns).values({ job: "curate", status: "failed", startedAt: at(10, 1, 10), finishedAt: at(10, 1, 10, 1) });
    const [p] = await db.insert(papers).values({ title: "A" }).returning();
    await db.insert(ingestJobs).values({ paperId: p.id, step: "extract", status: "failed" });
    await pauseProvider(db, "claude", at(10, 2, 14));
    return db;
  }
  const drop = (db: TestDb, table: string) => db.execute(sql.raw(`drop table ${table} cascade`));

  it("기준선 — 셋 다 서 있으면 실패 중 + 외 2건", async () => {
    const db = await seeded();
    expect(await loadHomeAlert(db, NOW)).toMatchObject({ label: ALERT_LABEL.failing, more: 2 });
  });

  it("잡(job_runs)이 던지면 — 실패 중만 빠지고 수집 실패·한도 정지는 남는다 · warn 한 줄", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = await seeded();
    await drop(db, "job_runs");
    expect(await loadHomeAlert(db, NOW)).toMatchObject({ label: ALERT_LABEL.ingestFailed, more: 1 });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("실패 중");
  });

  it("수집 실패(ingest_jobs)가 던지면 — 실패 중·한도 정지는 남는다", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = await seeded();
    await drop(db, "ingest_jobs");
    expect(await loadHomeAlert(db, NOW)).toMatchObject({ label: ALERT_LABEL.failing, more: 1 });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("수집 실패");
  });

  it("한도 정지(llm_policy)가 던지면 — 실패 중·수집 실패는 남는다", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = await seeded();
    await drop(db, "llm_policy");
    expect(await loadHomeAlert(db, NOW)).toMatchObject({ label: ALERT_LABEL.failing, more: 1 });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("한도 정지");
  });

  it("데몬(daemon_heartbeat)이 던지면 — 틱 지연도 같이 빠지고(맥박을 모른다) 나머지 경보는 남는다", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = await seeded();
    await drop(db, "daemon_heartbeat");
    expect(await loadHomeAlert(db, NOW)).toMatchObject({ label: ALERT_LABEL.failing, more: 2 });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("데몬");
  });

  it("수확 지연(repo_stats)이 던지면 — 수확 지연만 빠지고 실패 중·수집 실패·한도 정지는 남는다 · warn 한 줄", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = await seeded();
    // github 대상이 있어야 repo_stats를 읽는다(대상 0이면 질의 없이 끝난다).
    const [p] = await db.select({ id: papers.id }).from(papers).limit(1);
    await db.insert(paperRepos).values({ paperId: p.id, url: "https://g/r", owner: "o", name: "r", stars: 1, isOfficial: true });
    await drop(db, "repo_stats");
    expect(await loadHomeAlert(db, NOW)).toMatchObject({ label: ALERT_LABEL.failing, more: 2 });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("수확 지연");
  });

  it("@/jobs/view 동적 import가 실패하면 — 데몬·한도 섹션만 건너뛰고 잡·수집 실패는 나온다", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const db = await seeded(); // 잠금 있음 · 한도 정지 있음 — view가 살아 있었다면 한도 정지가 셋째로 센다
    vi.resetModules();
    vi.doMock("@/jobs/view", () => { throw new Error("view 로드 실패"); });
    const { loadHomeAlert: load } = await import("@/spotlight/alerts");
    expect(await load(db, NOW)).toMatchObject({ label: ALERT_LABEL.failing, more: 1 });
    expect(warn).toHaveBeenCalled();
  });
});
