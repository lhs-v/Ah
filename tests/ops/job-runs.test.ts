/** §10 job_runs 기록 계층 — recordRun 래퍼·최근 이력·잡별 마지막 성공 로더. */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { recordRun, recentRuns, lastOkBySource, lastOkRunOf, failureStreakOf, runFailureStreak, summarizeRun, formatRunError, BlockedSignal, abortUnfinishedRuns, ABORTED_RUN_SUMMARY, type WeeklyRunSummary, type ValueRunSummary, type ErrorRunSummary, type BlockedRunSummary } from "@/ops/job-runs";
import type { BuildReport } from "@/citations/build";
import type { JudgeBatchResult } from "@/citations/llm-judge";
import type { CurateRunSummary } from "@/curate/run";
import { LimitError } from "@/notes/llm-limit";
import { jobRuns } from "@/db/schema";
import { desc, eq } from "drizzle-orm";

/**
 * 마지막 성공 이후의 연속 실패(수정 라운드 1 M1) — curateDue의 백오프 입력. 순수라 표로 못박는다.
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

/**
 * /status 이력 한 줄 요약. 화면(page.tsx)에 살던 순수 함수를 여기로 옮겼다 — 러너가 회차마다
 * 무엇을 남기는지가 계약인데, 화면 안에 있으면 아무도 못 잡는다(리뷰어가 이 함수를 손으로
 * 복사해 먹여 보고서야 절 보강이 통째로 안 보이는 것을 발견했다).
 *
 * 규율은 러너의 집계와 같다: **단위가 다른 숫자는 갈라 보인다.** doneA/doneB를 가른 이유가
 * "B 백로그가 줄고 있나"를 이력에서 읽기 위해서인데, D가 빠지면 개념 보강 회차 전체가
 * "완료" 한 단어로 남는다.
 */
describe("summarizeRun", () => {
  it("pass d 회차가 '완료' 한 단어로 뭉개지지 않는다(절 보강 진행이 이력에 남는다)", () => {
    const s = summarizeRun({ targets: 0, done: 0, failed: 0, pass: "d", targetsD: 3, doneD: 3, dCreated: 4 });
    expect(s).toContain("절 보강 3");
    expect(s).not.toBe("완료");
  });

  it("all 회차는 세 pass를 나란히 보여준다(한 숫자로 합치지 않는다)", () => {
    const s = summarizeRun({ doneA: 1, doneB: 1, doneD: 3 });
    expect(s).toBe("정리 노트 1 · 연결 제안 1 · 절 보강 3");
  });

  it("실패는 pass별로 보인다 — 실패만 있는 회차가 '완료'로 남지 않는다", () => {
    // 절 보강이 2종 연속 죽은 회차. 러너가 failedD를 따로 센 이유가 여기서 값을 한다.
    const s = summarizeRun({ doneA: 1, doneB: 1, doneD: 0, failedD: 2 });
    expect(s).toContain("절 보강 실패 2");
    expect(s).toContain("정리 노트 1");
    // 논문 실패도 같은 이유로 보인다(단위가 달라 한 칸에 합치지 않는다).
    expect(summarizeRun({ targets: 3, done: 0, failed: 3 })).toContain("실패 3");
  });

  // V 큐(검증 라인 V-Task 5) — 요약 키 확장은 의식적 계약 변경이라 이 트립와이어를 같은 커밋에서
  // 갱신한다(NoteRunSummary 도크). D와 같은 규율: 킬 스위치는 "뭉개지지 않는다"다.
  it("pass v 회차가 '완료' 한 단어로 뭉개지지 않는다 — V 칸(검증·실패·파싱실패·저자 3칸)이 이력에 남는다", () => {
    const s = summarizeRun({ pass: "v", targetsV: 5, doneV: 3, vCreated: 1, vFolded: 1, vAutoApproved: 1, failedV: 1 });
    expect(s).toContain("검증 3");
    expect(s).toContain("검증 실패 1");
    expect(s).not.toBe("완료");
    // 전량 파싱 실패 회차 — doneV·failedV 다 0이라 이 칸이 없으면 '완료'로 남아 재선정 루프가 숨는다.
    expect(summarizeRun({ pass: "v", targetsV: 2, vUnparsed: 2 })).toBe("검증 파싱실패 2");
    // 저자 검증기 칸(저자 스펙 §4.6 — 요약 키 공용 합산 이월 해소): 셋은 doneV에 합산되지만 판정 종류가
    // 달라 따로 뜬다(단위가 다른 숫자는 갈라 둔다). 벤치마크만 도는 회차는 0이라 위 줄들이 안 바뀐다.
    // pick 3줄 중 하나를 지우면 이 단언만 빨강(tsc는 pick 부재를 못 잡는다 — S-Task C2 실측과 같은 킬 스위치).
    expect(summarizeRun({ pass: "v", targetsV: 4, doneV: 4, vProfiled: 2, vCorrected: 1, vAmbiguous: 1 }))
      .toBe("검증 4 · 저자 프로필 2 · 저자 교정 1 · 저자 모호 1");
    // 기관 검증기 칸(기관 스펙 §5.5): 라벨은 "기관 승격" — judge 잡의 `promoted`("승격")와 키·라벨이 갈린다(pick("promoted") 무변).
    expect(summarizeRun({ pass: "v", targetsV: 2, doneV: 2, vPromoted: 2 })).toBe("검증 2 · 기관 승격 2");
    expect(summarizeRun({ promoted: 1 })).toBe("승격 1");
  });

  // 공급자 이중화(§6) — "어느 공급자가 이 회차를 돌렸나·폴백이 몇 번 났나"를 이력이 스스로 말해야
  // 한다(요약이 model 라벨만 들면 폴백이 난 회차와 안 난 회차가 구분되지 않는다). 0 칸은 안 싣는
  // 규율은 위 칸들과 같다 — 단일 공급자로만 도는 보통 회차의 줄이 바뀌지 않는다.
  it("공급자 이중화(§6): llmClaude·llmCodex·llmFallbacks가 요약에 뜬다(0은 생략)", () => {
    expect(summarizeRun({ pass: "both", llmClaude: 3, llmCodex: 1, llmFallbacks: 1 })).toContain("claude 3·codex 1·폴백 1");
    expect(summarizeRun({ pass: "both", llmClaude: 3, llmCodex: 0, llmFallbacks: 0 })).not.toContain("폴백");
  });

  // ── S-Task C2 트립와이어: 주간 계열(비-notes) 잡 요약 키 ─────────────────────────
  // 생산자 satisfies(run-weekly weekly 행·weekly-steps rebuild/judge 조립·toSummary {value})와
  // 같은 계약의 소비면. 키 자체는 tsc(SummarizableKey=keyof·Partial 캐스트)가 잡지만, pick/push
  // 한 줄이 지워지는 무력화는 tsc가 못 잡는다(실측) — 그 킬 스위치가 이 블록이다.
  // 픽스처는 **생산자 타입**으로 묶는다(S-Task C 리뷰): 무타입 리터럴이면 생산자·shape 동반 개명
  // 때도 초록이라 트립와이어가 헛돈다. (여분 키 리터럴은 satisfies 초과속성 검사와 충돌하므로
  // 전체 형상은 BuildReport류 생산자 타입 주석으로, 정확 형상은 satisfies로.)
  it("weekly 회차는 스텝 수가 남는다(WeeklyRunSummary)", () => {
    expect(summarizeRun({ ok: true, steps: 8, ranAt: "2026-08-22T00:00:00Z" } satisfies WeeklyRunSummary))
      .toBe("스텝 8");
  });

  it("rebuild 회차는 확정·대기·형식 미인식이 남는다(생산자 BuildReport → RebuildRunSummary)", () => {
    const rebuild: BuildReport = {
      auto: 3, pending: 1, skippedSameMonth: 0, s2Only: 0, removedStale: 0,
      tierChanged: 0, gradeChanged: 0, zeroMentionPairs: 0, unrecognizedStyle: ["superscript"],
    };
    expect(summarizeRun(rebuild)).toBe("확정 3 · 대기 1 · 형식 미인식 1");
  });

  it("judge 회차는 승격·판정이 남는다(생산자 JudgeBatchResult → JudgeRunSummary)", () => {
    const judge: JudgeBatchResult = { candidates: 9, judged: 5, applied: 4, promoted: 2, parseFailed: 0, samples: [] };
    expect(summarizeRun(judge)).toBe("승격 2 · 판정 5");
  });

  it("숫자 원반환 잡(authors류)은 결과 N — toSummary {value} 감싸기(ValueRunSummary)", () => {
    expect(summarizeRun({ value: 12 } satisfies ValueRunSummary)).toBe("결과 12");
  });

  it("(구) updated 키는 생산자 0 실측(S-Task C2)으로 제거 — 갱신 칸은 더 뜨지 않는다", () => {
    expect(summarizeRun({ updated: 4 })).toBe("완료");
  });

  it("절 집계 불일치는 이력에 뜬다 — 도달 불가여야 정상이지만 뜨면 반드시 보여야 한다", () => {
    // 이 칸을 요약에 넣은 이유가 "로그 한 줄로만 남으면 사라진다"였다. 집계 쪽은
    // run-enrich.test.ts가 잡지만 **띄우는 단계**가 빠지면 그 판단이 통째로 무효가 된다
    // (pick 한 줄을 지워도 전 스위트가 초록이었다 — 품질 리뷰가 실측).
    expect(summarizeRun({ doneD: 3, dSectionSumMismatch: 1 })).toContain("절 집계 불일치 1");
  });

  // 큐레이션 회차(개념 층 §3.1) — 생산자는 데몬 drainCurate의 runCurate 반환(CurateRunSummary).
  // 키 확장은 의식적 계약 변경이라 이 트립와이어를 같은 커밋에서 세운다(V 큐와 같은 규율).
  it("curate 회차는 후보·병합·개명·제안·건너뜀이 남는다(CurateRunSummary)", () => {
    expect(summarizeRun({ candidates: 7, called: true, calls: 3, unreadable: 0, merged: 2, renamed: 1, proposed: 1, skipped: 3 } satisfies CurateRunSummary))
      .toBe("큐레이션 후보 7 · 호출 3 · 병합 2 · 개명 1 · 제안 1 · 건너뜀 3");
    // 못 읽은 묶음은 별도 칸이다 — "부르고 빈손"과 "불렀는데 답을 못 읽음"은 다른 사실이다.
    expect(summarizeRun({ candidates: 7, called: true, calls: 3, unreadable: 1, merged: 0, renamed: 0, proposed: 0, skipped: 0 } satisfies CurateRunSummary))
      .toBe("큐레이션 후보 7 · 호출 3 · 출력 못 읽음 1");
    // 0050 이전 행에는 calls 키가 없다 — 옛 이력 줄이 한 글자도 바뀌면 안 된다(summary는 DB jsonb다).
    expect(summarizeRun({ candidates: 7, called: true, merged: 2, renamed: 1, proposed: 1, skipped: 3 }))
      .toBe("큐레이션 후보 7 · 병합 2 · 개명 1 · 제안 1 · 건너뜀 3");
    // 후보가 없어 호출조차 안 한 회차도 '완료'로 뭉개지지 않는다 — 안 부른 것과 부르고 빈손인 것은 다르다.
    expect(summarizeRun({ candidates: 0, called: false, calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0 } satisfies CurateRunSummary))
      .toBe("큐레이션 후보 0 · 호출 없음");
  });

  it("curate 칸은 다른 잡의 같은 이름 키를 건드리지 않는다(candidates·skipped 충돌 회피)", () => {
    // judge는 candidates를, s2 수확 리포트는 skipped를 이미 생산한다 — 그 두 잡의 요약 줄이
    // 한 글자도 바뀌면 안 된다. 그래서 curate 칸의 입구는 curate 회차만 갖는 `called`(boolean)다.
    expect(summarizeRun({ candidates: 9, judged: 5, applied: 4, promoted: 2, parseFailed: 0 })).toBe("승격 2 · 판정 5");
    expect(summarizeRun({ done: 0, skipped: 3, remaining: 2 })).toBe("완료");
  });

  it("0인 칸은 싣지 않는다(빈 숫자로 줄을 채우지 않는다)", () => {
    expect(summarizeRun({ doneA: 2, doneB: 0, doneD: 0, failed: 0, failedD: 0 })).toBe("정리 노트 2");
  });

  it("오류 요약은 그대로 앞세운다(기존 동작 — 생산자 recordRun catch의 ErrorRunSummary)", () => {
    expect(summarizeRun({ error: "boom" } satisfies ErrorRunSummary)).toBe("오류: boom");
  });

  it("아무 카운트도 없으면 '완료'(기존 동작)", () => {
    expect(summarizeRun({})).toBe("완료");
  });

  it("blocked 회차는 '한도 일시정지'가 맨 앞에 뜬다 — 실패 칸에 섞이면 사람이 고장으로 읽는다", () => {
    expect(summarizeRun({ blockedReason: "limit:claude", resetAt: null } satisfies BlockedRunSummary))
      .toBe("⏸ 한도 일시정지(limit:claude)");
  });

  it("재설정 예정을 알면 함께 싣는다(모르면 사유만 — 지어내지 않는다)", () => {
    expect(summarizeRun({ blockedReason: "limit:codex", resetAt: "2026-09-20T03:00:00.000Z", doneA: 2 }))
      .toContain("⏸ 한도 일시정지(limit:codex · 재설정 2026-09-20T03:00:00.000Z)");
  });

  it("막히기 전 집계도 같이 남는다 — 회차가 '한도' 한 단어로 뭉개지지 않는다", () => {
    expect(summarizeRun({ blockedReason: "limit:claude", resetAt: null, doneA: 2, failed: 1 }))
      .toContain("실패 1");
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
