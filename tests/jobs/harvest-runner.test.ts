/**
 * 수확 잡 러너(실행 구조 리뉴얼 §2 · Task 5 — 6종 · 2026-10-23 citations.snapshot은 PGlite로 끝 절) — 외부 API는 HarvestFns 목으로 막고 판정만 본다.
 * ok/partial/failed: 격리된 실패 중 **일시적인 것**(429·5xx·네트워크)만 partial(백오프 없이 다음 틱),
 * 결정적 실패는 counters.failed로만 남기고 ok, 스텝 전체가 던지면 failed(runRound는 던지지 않는다).
 * hasWork: cwc·github·conferences·rebuild는 1(주기만), s2 = 폴백 논문 + 낡은 논문 수, authors = 대상 수(PGlite).
 * counters 키는 판정 R36 표(Task 8 요약이 그대로 읽는다) — ok 케이스가 잡마다 키 전부를 toEqual로 핀한다.
 * 레지스트리(src/jobs/registry.ts)는 이 태스크 시점에 없다 — 배선 핀은 Task 6 registry.test ④ 몫(R29).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, authors, paperAuthors, paperCitationHistory, jobUnitFailures } from "@/db/schema";
import { UNIT_FAILURE_GIVE_UP } from "@/jobs/runners/cooldown";
import type { CaptureDeps, RecaptureReport } from "@/capture/capture";
import { citationHistoryDay } from "@/ingest/citation-history";
import type { Db } from "@/db/client";
import {
  createHarvestRunners, HARVEST_RUNNERS, REAL_HARVEST_FNS, S2_429_CIRCUIT, isTransientHarvestError, partialReason,
  type HarvestFns,
} from "@/jobs/runners/harvest";
import { TARGET_MAX_AGE_DAYS, countDueTargets } from "@/jobs/coverage";
import { openRound, closeRound } from "@/jobs/run-record";
import { loadRunFacts } from "@/jobs/state";
import { authorProfileTargets, type AuthorHarvestDeps } from "@/ingest/harvest";
import type { HarvestJobId, JobCtx, JobRunners } from "@/jobs/runners/types";
import { s2ByArxivId } from "@/ingest/semantic-scholar";
import { cwcPaperByArxiv } from "@/ingest/cwc";
import { hfDatasetSha } from "@/ingest/conferences";
import type { EffectiveJobPolicy } from "@/jobs/policy";
import { JOB_META } from "@/jobs/registry-meta";

const POLICY: EffectiveJobPolicy = {
  jobId: "s2", enabled: true, perHour: null, intervalDays: 7,
  provider: "claude", fallback: false, model: null, effort: null,
  fallbackProvider: null, fallbackModel: null, fallbackEffort: null, escalation: null, manualRequestedAt: null,
};
function ctxOf(db: unknown, over: Partial<EffectiveJobPolicy> = {}): JobCtx {
  return { db, policy: { ...POLICY, ...over }, log: () => {}, shouldStop: () => false, manual: false } as unknown as JobCtx;
}
const NODB = {} as Db;
const DAY = 86_400_000;

function fns(over: Partial<HarvestFns> = {}): HarvestFns {
  return {
    cwcBatch: vi.fn(async () => ({ done: 3, skipped: 0, failed: [], remaining: 5 })),
    seedBenchmarks: vi.fn(async () => ({ benchmarks: 1, links: 2 })),
    github: vi.fn(async () => ({ targets: 10, done: 10, skipped: 0, gone: 1, rateStopped: false, rateRemaining: 40, points: 10 })),
    conferences: vi.fn(async () => ({ conferences: 4, scanned: ["iclr-2026"], deferred: 0, matched: 7, labeled: 5, errors: [] })),
    s2FillDeps: { byArxivId: vi.fn(async () => null), paceMs: 0 },
    s2Fill: vi.fn(async () => 2),
    s2Deps: { paper: vi.fn(async () => null), references: vi.fn(async () => []), reception: vi.fn(async () => []), paceMs: 0 },
    s2Batch: vi.fn(async () => ({ done: 8, skipped: 0, missing: 1, failed: [], remaining: 0, refsSkipped: 5, receptionSkipped: 3 })),
    seedAliases: vi.fn(async () => ({})),
    authorDuplicates: vi.fn(async () => ({ merged: 0, cards: 0 })),
    authorDeps: { batch: vi.fn(async () => new Map()), one: vi.fn(async () => null) },
    authors: vi.fn(async () => 4),
    rebuild: vi.fn(async () => ({
      auto: 10, pending: 2, skippedSameMonth: 0, s2Only: 1, removedStale: 0,
      tierChanged: 0, gradeChanged: 0, zeroMentionPairs: 3, unrecognizedStyle: ["x"],
    })),
    s2CountsBatch: vi.fn(async () => new Map()),
    s2Retries: { reset: vi.fn(), count: vi.fn(() => 0) },
    captureDeps: { s2MatchByTitle: vi.fn(async () => null), s2ByDoi: vi.fn(async () => null) },
    recapture: vi.fn(async () => NO_RECAPTURE),
    ...over,
  };
}
const NO_RECAPTURE: RecaptureReport = { tried: 0, resolved: 0, notFound: 0, cleared: 0, skipped: 0, failed: [] };

describe("harvest runRound — 전부 성공이면 ok", () => {
  it("6잡 모두 ok · 카운터·단위 수는 현행 리포트에서(counters 키 표 R36 — 값은 전부 숫자)", async () => {
    const f = fns();
    const r = createHarvestRunners(f);
    const ctx = ctxOf(NODB);
    expect(await r.cwc.runRound(ctx)).toEqual({ status: "ok", unitCount: 3, counters: { done: 3, skipped: 0, failed: 0, remaining: 5, benchmarks: 1, links: 2 } });
    expect(await r.github.runRound(ctx)).toEqual({ status: "ok", unitCount: 10, counters: { targets: 10, done: 10, skipped: 0, gone: 1, rateStopped: 0, points: 10 } });
    expect(await r.conferences.runRound(ctx)).toEqual({
      status: "ok", unitCount: 1,
      counters: { conferences: 4, scanned: 1, deferred: 0, matched: 7, labeled: 5, errors: 0 },
    });
    expect(await r.s2.runRound(ctx)).toEqual({ status: "ok", unitCount: 10, counters: { filled: 2, done: 8, skipped: 0, missing: 1, failed: 0, remaining: 0, retries: 0, refsSkipped: 5, receptionSkipped: 3, recaptured: 0 } });
    expect(await r.authors.runRound(ctx)).toEqual({ status: "ok", unitCount: 4, counters: { updated: 4, failed: 0, retries: 0 } });
    expect(await r.rebuild.runRound(ctx)).toEqual({
      status: "ok", unitCount: 1,
      counters: {
        auto: 10, pending: 2, skippedSameMonth: 0, s2Only: 1, removedStale: 0,
        tierChanged: 0, gradeChanged: 0, zeroMentionPairs: 3, unrecognizedStyle: 1,
      },
    });
  });
  it("순서 의존은 잡 안에서 유지 — cwc는 수확 뒤 벤치마크 시드, s2는 폴백 채움 → 재수확 → 기관 별칭", async () => {
    const f = fns();
    const r = createHarvestRunners(f);
    await r.cwc.runRound(ctxOf(NODB));
    await r.s2.runRound(ctxOf(NODB));
    const order = (fn: unknown) => vi.mocked(fn as () => unknown).mock.invocationCallOrder[0];
    expect(order(f.cwcBatch)).toBeLessThan(order(f.seedBenchmarks));
    expect(order(f.s2Fill)).toBeLessThan(order(f.s2Batch));
    expect(order(f.s2Batch)).toBeLessThan(order(f.seedAliases));
  });
  it("S2 재시도 수 — s2·authors 회차가 시작에 리셋하고 끝에 읽어 counters.retries로 싣는다", async () => {
    // 회차 동안 S2 요청 층이 3번 물러났다고 치는 눈금 — 수확 함수가 도는 동안 오른다.
    let n = 99; // 앞 회차가 남긴 값 — 리셋이 지워야 한다
    const s2Retries = { reset: vi.fn(() => { n = 0; }), count: vi.fn(() => n) };
    const f = fns({
      s2Retries,
      s2Batch: vi.fn(async () => { n += 3; return { done: 8, skipped: 0, missing: 0, failed: [], remaining: 0, refsSkipped: 0, receptionSkipped: 0 }; }),
      authors: vi.fn(async () => { n += 2; return 4; }),
    });
    const r = createHarvestRunners(f);
    expect((await r.s2.runRound(ctxOf(NODB))).counters.retries).toBe(3);
    expect((await r.authors.runRound(ctxOf(NODB))).counters.retries).toBe(2);
    expect(s2Retries.reset).toHaveBeenCalledTimes(2);
  });
  it("회차 크기용 주기 — 정책 intervalDays를 넘기고, 정책이 비면 메타 기본값(cwc·github·s2·authors)", async () => {
    const f = fns();
    const r = createHarvestRunners(f);
    await r.cwc.runRound(ctxOf(NODB, { intervalDays: 7 }));
    await r.github.runRound(ctxOf(NODB, { intervalDays: 3 }));
    await r.s2.runRound(ctxOf(NODB, { intervalDays: null }));
    await r.authors.runRound(ctxOf(NODB, { intervalDays: 2 }));
    await r.authors.runRound(ctxOf(NODB, { intervalDays: null }));
    expect(vi.mocked(f.cwcBatch)).toHaveBeenCalledWith(NODB, 7);
    expect(vi.mocked(f.github)).toHaveBeenCalledWith(NODB, 3);
    expect(vi.mocked(f.s2Batch).mock.calls[0][2]).toBe(JOB_META.s2.defaults.intervalDays);
    expect(vi.mocked(f.authors).mock.calls.map((c) => c[2])).toEqual([2, JOB_META.authors.defaults.intervalDays]);
    expect(JOB_META.authors.defaults.intervalDays).toBe(1);
  });
});

describe("harvest runRound — 부분 실패는 partial(일시적인 것만)", () => {
  it("s2 429 → partial + 사유", async () => {
    const r = createHarvestRunners(fns({ s2Batch: vi.fn(async () => ({ done: 7, skipped: 0, missing: 0, failed: [{ id: "p1", error: "Error: Semantic Scholar 429: slow down" }], remaining: 0, refsSkipped: 0, receptionSkipped: 0 })) }));
    const out = await r.s2.runRound(ctxOf(NODB));
    expect(out.status).toBe("partial");
    expect(out.error).toContain("일시 실패 1건");
    expect(out.error).toContain("429");
    expect(out.counters.failed).toBe(1);
  });
  it("s2 결정적 실패(no s2Id)는 ok — 매 틱 같은 실패로 외부 API를 두드리지 않는다", async () => {
    const r = createHarvestRunners(fns({ s2Batch: vi.fn(async () => ({ done: 7, skipped: 0, missing: 0, failed: [{ id: "p1", error: "Error: no s2Id" }], remaining: 0, refsSkipped: 0, receptionSkipped: 0 })) }));
    const out = await r.s2.runRound(ctxOf(NODB));
    expect([out.status, out.counters.failed, out.error]).toEqual(["ok", 1, undefined]);
  });
  it("s2 fill 단계의 429도 가로채 partial·failed에 반영 — fill 함수가 개별 실패를 삼켜도", async () => {
    const f = fns({
      s2FillDeps: { byArxivId: vi.fn(async () => { throw new Error("Semantic Scholar 429: slow"); }), paceMs: 0 },
      // 실물 fillS2ForFallbackPapers처럼 개별 실패를 미색인으로 삼키는 목.
      s2Fill: vi.fn(async (_db: Db, deps) => { await deps.byArxivId("2401.00001").catch(() => null); return 0; }),
    });
    const out = await createHarvestRunners(f).s2.runRound(ctxOf(NODB));
    expect([out.status, out.counters.failed, out.unitCount]).toEqual(["partial", 1, 8]);
    expect(out.error).toContain("Semantic Scholar 429");
  });
  it("cwc 네트워크(fetch failed) → partial", async () => {
    const r = createHarvestRunners(fns({ cwcBatch: vi.fn(async () => ({ done: 2, skipped: 0, failed: [{ id: "p", error: "TypeError: fetch failed" }], remaining: 1 })) }));
    expect((await r.cwc.runRound(ctxOf(NODB))).status).toBe("partial");
  });
  it("conferences 5xx → partial", async () => {
    const r = createHarvestRunners(fns({ conferences: vi.fn(async () => ({ conferences: 4, scanned: [], deferred: 0, matched: 0, labeled: 0, errors: ["iclr-2026 sha: Error: HTTP 503 https://huggingface.co/api/datasets/x"] })) }));
    const out = await r.conferences.runRound(ctxOf(NODB));
    expect([out.status, out.counters.errors]).toEqual(["partial", 1]);
  });
  it("github 한도 근접 중단(rateStopped) → partial", async () => {
    const r = createHarvestRunners(fns({ github: vi.fn(async () => ({ targets: 105, done: 45, skipped: 0, gone: 0, rateStopped: true, rateRemaining: 4, points: 45 })) }));
    const out = await r.github.runRound(ctxOf(NODB));
    expect([out.status, out.counters.rateStopped]).toEqual(["partial", 1]);
    expect(out.error).toContain("GitHub 한도");
  });
  it("authors — deps 예외를 가로채 센다: 429는 partial, 그 밖은 ok(failed 카운트만)", async () => {
    const throwing = (msg: string) => fns({
      authorDeps: { batch: vi.fn(async () => { throw new Error(msg); }), one: vi.fn(async () => null) },
      // 실물 harvestAuthorProfiles처럼 묶음 실패를 삼키는 목 — 러너가 deps 감싸기로 실패를 봐야 한다.
      authors: vi.fn(async (_db: Db, deps: AuthorHarvestDeps) => { await deps.batch(["s2-a"]).catch(() => null); return 0; }),
    });
    const a = await createHarvestRunners(throwing("Semantic Scholar 429: x")).authors.runRound(ctxOf(NODB));
    expect([a.status, a.counters]).toEqual(["partial", { updated: 0, failed: 1, retries: 0 }]);
    const b = await createHarvestRunners(throwing("bad json")).authors.runRound(ctxOf(NODB));
    expect([b.status, b.counters]).toEqual(["ok", { updated: 0, failed: 1, retries: 0 }]);
  });
  it("authors — 회차 끝에 다시 보내 받은 묶음(같은 인자 호출이 뒤에 통과)은 일시 실패로 세지 않는다 · 다시 보낸 것도 던지면 그대로 센다(2026-12-02)", async () => {
    const run = (failAlways: boolean) => {
      let n = 0;
      return fns({
        authorDeps: {
          batch: vi.fn(async (ids: readonly string[]) => {
            if (ids[0] === "s2-a" && (failAlways || n++ === 0)) throw new Error("Semantic Scholar 429: x");
            return new Map();
          }),
          one: vi.fn(async () => null),
        },
        // 실물처럼 묶음 실패를 삼키고, 회차 끝에 거절된 묶음을 한 번 더 보내는 목.
        authors: vi.fn(async (_db: Db, deps: AuthorHarvestDeps) => {
          for (const ids of [["s2-a"], ["s2-b"], ["s2-a"]]) await deps.batch(ids).catch(() => null);
          return 0;
        }),
      });
    };
    const recovered = await createHarvestRunners(run(false)).authors.runRound(ctxOf(NODB));
    expect([recovered.status, recovered.counters]).toEqual(["ok", { updated: 0, failed: 0, retries: 0 }]);
    const still = await createHarvestRunners(run(true)).authors.runRound(ctxOf(NODB));
    expect([still.status, still.counters.failed]).toEqual(["partial", 2]);
  });
  it("스텝 전체가 던지면 failed — runRound는 던지지 않는다", async () => {
    const r = createHarvestRunners(fns({ cwcBatch: vi.fn(async () => { throw new Error("CWC 403: UA"); }) }));
    await expect(r.cwc.runRound(ctxOf(NODB))).resolves.toEqual({ status: "failed", unitCount: 0, counters: {}, error: "CWC 403: UA" });
  });
  it.each([
    ["Error: Semantic Scholar 429: x", true], ["TypeError: fetch failed", true],
    ["Error: HTTP 503 https://huggingface.co/api/datasets/x", true], ["Error: CWC 520: cloudflare", true],
    ["Error: Semantic Scholar 529: overloaded", true],
    ["ETIMEDOUT", true], ["The operation timed out", true], ["Error: no s2Id", false], ["CWC 404: gone", false],
    // 상태 토큰이 있으면 그 상태만 본다 — 본문의 숫자·어휘로 흔들리지 않는다.
    ["Error: Semantic Scholar 400: retry after 429 seconds, rate limit", false],
    ["Error: CWC 403: upstream timed out 503", false],
    // 상태 토큰 없는 맨 숫자는 일시 실패가 아니다(종전 단어 경계 429 정규식의 과탐).
    ["Error: paper 4290 missing field 503x", false],
  ])("isTransientHarvestError(%s) = %s", (msg, want) => {
    expect(isTransientHarvestError(msg)).toBe(want);
  });
  it("partialReason — 일시적인 것이 없으면 null", () => {
    expect(partialReason(["Error: no s2Id"])).toBeNull();
    expect(partialReason(["Error: no s2Id", "TypeError: fetch failed"])).toBe("일시 실패 1건 — TypeError: fetch failed");
  });
});

describe("isTransientHarvestError — 실 클라이언트가 실제로 던지는 문자열(재시도 소진 후)", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  /** 실 클라이언트를 부르고 재시도 백오프(setTimeout)를 가짜 시계로 소진시켜 최종 예외를 문자열로 받는다 —
   *  수확 함수가 failed[].error·errors에 싣는 것과 같은 String(e) 형식. */
  async function thrownBy(call: () => Promise<unknown>, res: () => Response | Promise<Response>): Promise<string> {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async () => res()));
    let msg = "(던지지 않음)";
    const p = call().catch((e: unknown) => { msg = String(e); });
    await vi.runAllTimersAsync();
    await p;
    return msg;
  }
  it.each<[string, () => Promise<unknown>, () => Response | Promise<Response>, RegExp, boolean]>([
    ["s2Get 429", () => s2ByArxivId("2401.00001"), () => new Response("slow down", { status: 429 }), /^Error: Semantic Scholar 429: slow down$/, true],
    ["s2Get 400", () => s2ByArxivId("2401.00001"), () => new Response("bad fields; retry after 429", { status: 400 }), /^Error: Semantic Scholar 400: /, false],
    ["s2Get 네트워크", () => s2ByArxivId("2401.00001"), () => Promise.reject(new TypeError("fetch failed")), /^TypeError: fetch failed$/, true],
    ["cwcGet 503", () => cwcPaperByArxiv("2401.00001"), () => new Response("unavailable", { status: 503 }), /^Error: CWC 503: unavailable$/, true],
    ["cwcGet 403", () => cwcPaperByArxiv("2401.00001"), () => new Response("forbidden", { status: 403 }), /^Error: CWC 403: forbidden$/, false],
    ["conferences getJson 502", () => hfDatasetSha("org/ds"), () => new Response("", { status: 502 }), /^Error: HTTP 502 https:\/\/huggingface\.co\//, true],
  ])("%s", async (_name, call, res, shape, want) => {
    const msg = await thrownBy(call, res);
    expect(msg).toMatch(shape);
    expect(isTransientHarvestError(msg)).toBe(want);
  });
});

describe("harvest hasWork", () => {
  it("cwc·github·conferences·rebuild는 1(주기만 본다)", async () => {
    for (const id of ["cwc", "github", "conferences", "rebuild"] as const) {
      expect(await HARVEST_RUNNERS[id].hasWork(ctxOf(NODB))).toBe(1);
    }
  });
  it("s2 = 폴백 논문(s2Id null ∧ arxivId) + s2Id 있고 s2FetchedAt이 null이거나 목표 최대 나이(10일)를 넘긴 논문 — 정책 주기와 무관", async () => {
    const db = await createTestDb();
    const now = Date.now();
    await db.insert(papers).values([
      { title: "A 폴백", arxivId: "2401.00001" },
      { title: "F 폴백(최근 시도)", arxivId: "2401.00002", s2FetchedAt: new Date(now) },
      { title: "B 미수확", s2Id: "s2-b" },
      { title: "C 신선", s2Id: "s2-c", s2FetchedAt: new Date(now) },
      { title: "G 9일 전(목표 안)", s2Id: "s2-g", s2FetchedAt: new Date(now - 9 * DAY) },
      { title: "D 11일 전", s2Id: "s2-d", s2FetchedAt: new Date(now - 11 * DAY) },
      { title: "E 식별자 없음" },
    ]);
    expect(TARGET_MAX_AGE_DAYS.s2).toBe(10);
    expect(await HARVEST_RUNNERS.s2.hasWork(ctxOf(db))).toBe(4);                     // A·F·B·D
    expect(await HARVEST_RUNNERS.s2.hasWork(ctxOf(db, { intervalDays: 14 }))).toBe(4); // 주기는 낡음 기준이 아니다
    expect(await countDueTargets(db, "s2")).toBe(2);                                 // 재수확 회차 대상 = B·D(폴백 제외)
  });
  it("authors = 목표 나이(7일)를 넘긴(또는 미수확) 프로필 대상 수(authorProfileTargets ∩ 신선도) — 비면 0", async () => {
    const db = await createTestDb();
    expect(await HARVEST_RUNNERS.authors.hasWork(ctxOf(db))).toBe(0);
    const ps = await db.insert(papers).values([{ title: "P0" }, { title: "P1" }, { title: "P2" }]).returning();
    const [a] = await db.insert(authors).values({ name: "one", slug: "one", s2AuthorId: "s2-one" }).returning();
    for (const [i, p] of ps.entries()) await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: i });
    expect(await HARVEST_RUNNERS.authors.hasWork(ctxOf(db))).toBe(1);
    expect((await authorProfileTargets(db)).get(a.id)).toBe("s2-one");
    await db.update(authors).set({ authorFetchedAt: new Date(Date.now() - DAY) });
    expect(await HARVEST_RUNNERS.authors.hasWork(ctxOf(db))).toBe(0); // 신선 — 대상이지만 할 일은 아니다
  });
});

// 2026-10-25 후속 5 — s2·authors가 매시간 돌며 신선한 논문까지 회차 크기만큼 다시 받아(하루 24배) 429 → partial → 반복이던 고리.
// 회차 대상 = 목표 나이를 넘긴 대상만 · 연속 429 S2_429_CIRCUIT건이면 그 자리에서 멈추고 1시간 물러난다(PGlite + 실물 수확 함수, S2만 목).
describe("S2 회차 — 목표 나이를 넘긴 대상만 · 429 회로", () => {
  const S2_429 = "Semantic Scholar 429: Too Many Requests";
  /** 실물 s2Batch(harvestBatch + dueCutoff) · 채움은 목(0) · S2 fetch만 목 — paper가 null이면 "missing"(시도 시각만 찍는다). */
  const s2Fns = (paper: HarvestFns["s2Deps"]["paper"], retries?: HarvestFns["s2Retries"]) => fns({
    s2Fill: vi.fn(async () => 0),
    s2Batch: REAL_HARVEST_FNS.s2Batch,
    s2Deps: { paper, references: vi.fn(async () => []), reception: vi.fn(async () => []), paceMs: 0 },
    ...(retries ? { s2Retries: retries } : {}),
  });

  it("s2: 신선한 논문은 회차 크기가 남아도 안 집는다 — 오래된 순 stale만 · 회차 뒤 hasWork·countDueTargets가 같이 준다", async () => {
    const db = await createTestDb();
    const now = Date.now();
    await db.insert(papers).values([
      { title: "미수확", s2Id: "s2-never" },
      { title: "20일 전", s2Id: "s2-old", s2FetchedAt: new Date(now - 20 * DAY) },
      { title: "11일 전", s2Id: "s2-stale", s2FetchedAt: new Date(now - 11 * DAY) },
      { title: "9일 전", s2Id: "s2-fresh9", s2FetchedAt: new Date(now - 9 * DAY) },
      { title: "어제", s2Id: "s2-fresh1", s2FetchedAt: new Date(now - DAY) },
    ]);
    expect(await HARVEST_RUNNERS.s2.hasWork(ctxOf(db))).toBe(3);
    const paper = vi.fn(async (_s2Id: string) => null);
    // 회차 크기 = ⌈대상 5 × 주기 10 ÷ 목표 10⌉ = 5 — 크기가 남아도 신선한 둘은 집지 않는다.
    const out = await createHarvestRunners(s2Fns(paper)).s2.runRound(ctxOf(db, { intervalDays: 10 }));
    expect(paper.mock.calls.map((c) => c[0])).toEqual(["s2-never", "s2-old", "s2-stale"]);
    expect([out.status, out.counters.missing, out.counters.circuit]).toEqual(["ok", 3, undefined]);
    expect(await HARVEST_RUNNERS.s2.hasWork(ctxOf(db))).toBe(0);
    expect(await countDueTargets(db, "s2")).toBe(0);
  });

  it("authors: 신선한 저자는 안 집는다 — 목표 21일을 넘긴 저자만(8일 전은 목표 7일이던 12-02까지 대상이었다)", async () => {
    const db = await createTestDb();
    const ps = await db.insert(papers).values([{ title: "P0" }, { title: "P1" }, { title: "P2" }]).returning();
    const now = Date.now();
    const as = await db.insert(authors).values([
      { name: "fresh", slug: "fresh", s2AuthorId: "s2-fresh", authorFetchedAt: new Date(now - DAY) },
      { name: "week", slug: "week", s2AuthorId: "s2-week", authorFetchedAt: new Date(now - 8 * DAY) },
      { name: "stale", slug: "stale", s2AuthorId: "s2-stale", authorFetchedAt: new Date(now - 22 * DAY) },
    ]).returning();
    for (const a of as) for (const [i, p] of ps.entries()) await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: i });
    expect(await HARVEST_RUNNERS.authors.hasWork(ctxOf(db))).toBe(1);
    const batch = vi.fn(async (_ids: readonly string[]) => new Map()); // 묶음이 답하지 않고
    const one = vi.fn(async (_id: string) => null); // 한 명 조회도 404 — 시도 시각만 찍는다
    const f = fns({ authors: REAL_HARVEST_FNS.authors, authorDeps: { batch, one } });
    await createHarvestRunners(f).authors.runRound(ctxOf(db, { intervalDays: 21 })); // 회차 크기 ⌈3 × 21 ÷ 21⌉ = 3 — 자리가 남아도 신선한 둘은 안 집는다
    expect(batch.mock.calls.map((c) => c[0])).toEqual([["s2-stale"]]);
    expect(one.mock.calls.map((c) => c[0])).toEqual(["s2-stale"]);
    expect(await countDueTargets(db, "authors")).toBe(0);
  });

  it("연속 429 5건 → 회차를 그 자리에서 멈춘다 · partial + 사유 · counters.circuit · 닫힌 행의 백오프 = 끝 시각 + 1시간", async () => {
    const db = await createTestDb();
    await db.insert(papers).values(Array.from({ length: 10 }, (_, i) => ({ title: `P${i}`, s2Id: `s2-${i}` })));
    const paper = vi.fn(async () => { throw new Error(S2_429); });
    const out = await createHarvestRunners(s2Fns(paper)).s2.runRound(ctxOf(db, { intervalDays: 10 }));
    expect(S2_429_CIRCUIT).toBe(5);
    expect(paper).toHaveBeenCalledTimes(5); // 남은 5편은 다음 회차 — 두드리지 않았다
    expect(out.status).toBe("partial");
    expect(out.error).toMatch(/^S2 429 회로 — 연속 거절 5건에 중단/); // 5 = 회로를 연 연속 거절 수(처리한 대상 수가 아니다)
    expect(out.counters).toMatchObject({ done: 0, failed: 5, circuit: 1 });
    // 데몬이 닫는 그대로(run-record) 기록하면 판정 입력(loadRunFacts)이 1시간 물러남을 읽는다 — 다음 틱은 jobVerdict "backoff".
    const started = new Date(Date.now() - 3 * 60_000);
    const ended = new Date(Date.now() - 60_000);
    const id = await openRound(db, "s2", started);
    await closeRound(db, id, out, { limit: null }, ended);
    const facts = await loadRunFacts(db, "s2", true);
    expect(facts.backoffUntil).toEqual(new Date(ended.getTime() + 60 * 60_000));
    expect(facts.lastDoneAt).toBeNull(); // 처리 0건 partial은 "돌았다"가 아니다(주기 도래 — 물러남이 막는다)
  });

  it("429 4건 뒤 성공이면 회로가 안 걸린다(성공이 이음을 끊는다) · 거절된 4편은 회차 끝에 한 번 더 보내 받는다(2026-12-02) · 요청 층 재시도도 이음에 센다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values(Array.from({ length: 8 }, (_, i) => ({ title: `P${i}`, s2Id: `s2-${i}` })));
    let calls = 0;
    const flaky = vi.fn(async () => { if (calls++ < 4) throw new Error(S2_429); return null; });
    const out = await createHarvestRunners(s2Fns(flaky)).s2.runRound(ctxOf(db, { intervalDays: 10 }));
    expect(flaky).toHaveBeenCalledTimes(12); // 8편 + 끝에 다시 보낸 4편(s2RoundRetry)
    expect(out.status).toBe("ok"); // 다시 보내 받았다 — 남은 일시 실패가 없다
    expect(out.counters).toMatchObject({ failed: 0, missing: 8 });
    expect(out.counters.circuit).toBeUndefined();
    // 한 호출이 재시도 2번 끝에 429면 3건 — 두 호출이 연달아 그러면 6 ≥ 5로 걸린다.
    const db2 = await createTestDb();
    await db2.insert(papers).values(Array.from({ length: 8 }, (_, i) => ({ title: `P${i}`, s2Id: `s2-${i}` })));
    let n = 0;
    const retries = { reset: vi.fn(() => { n = 0; }), count: vi.fn(() => n) };
    const retried = vi.fn(async () => { n += 2; throw new Error(S2_429); });
    const tripped = await createHarvestRunners(s2Fns(retried, retries)).s2.runRound(ctxOf(db2, { intervalDays: 10 }));
    expect(retried).toHaveBeenCalledTimes(2);
    expect(tripped.error).toMatch(/^S2 429 회로 — 연속 거절 6건에 중단/);
    expect(tripped.counters).toMatchObject({ retries: 4, circuit: 1 });
  });
});

// 2026-11-08 — 대화 포착 중 S2가 답하지 못한(429·5xx·망) ref를 s2 회차가 다시 묻는다(capture.ts recaptureTransient). 새 잡이 아니라 s2 회차의
// 한 갈래다: 같은 S2 회로·간격·이력 줄을 쓴다(파편화하지 않는다 — 다른 S2 잡과 같은 규칙).
describe("s2 회차 — 포착 다시 묻기(2026-11-08)", () => {
  const S2_429 = "Semantic Scholar 429: Too Many Requests";

  it("재수확 뒤에 같은 S2 회로로 감싼 deps로 부른다 · 다시 찾은 수는 counters.recaptured·단위 수에 · 그 일시 실패는 partial 사유에", async () => {
    let seen: { deps: CaptureDeps; opts: { manual: boolean; shouldStop: () => boolean } } | null = null;
    const titles: string[] = [];
    const order: string[] = [];
    const f = fns({
      s2Batch: vi.fn(async () => { order.push("batch"); return { done: 8, skipped: 0, missing: 1, failed: [], remaining: 0, refsSkipped: 5, receptionSkipped: 3 }; }),
      captureDeps: { s2MatchByTitle: vi.fn(async (t: string) => { titles.push(t); return null; }), s2ByDoi: vi.fn(async () => null) },
      recapture: vi.fn(async (_db: Db, deps: CaptureDeps, opts: { manual: boolean; shouldStop: () => boolean }) => {
        order.push("recapture");
        seen = { deps, opts };
        await deps.s2MatchByTitle("Some Ref");
        return { tried: 3, resolved: 2, notFound: 0, cleared: 1, skipped: 0, failed: [`Error: ${S2_429}`] };
      }),
    });
    const r = await createHarvestRunners(f).s2.runRound(ctxOf(NODB));
    expect(order).toEqual(["batch", "recapture"]);
    expect(titles).toEqual(["Some Ref"]); // 감싼 deps가 원래 함수를 부른다
    expect(seen!.opts.manual).toBe(false);
    expect(seen!.opts.shouldStop()).toBe(false);
    expect(r).toMatchObject({ status: "partial", unitCount: 12, counters: expect.objectContaining({ recaptured: 2, failed: 1 }) });
    expect(r.error).toContain(S2_429);
  });

  it("앞 갈래에서 429 회로가 열리면 다시 묻기는 묻지 않는다 — shouldStop이 같은 회로를 본다", async () => {
    let stopSeen: boolean | null = null;
    const f = fns({
      s2Deps: { paper: vi.fn(async () => { throw new Error(S2_429); }), references: vi.fn(async () => []), reception: vi.fn(async () => []), paceMs: 0 },
      s2Batch: vi.fn(async (_db: Db, deps: HarvestFns["s2Deps"]) => {
        for (let i = 0; i < S2_429_CIRCUIT; i++) await deps.paper("x").catch(() => {});
        return { done: 0, skipped: 0, missing: 0, failed: [], remaining: 0, refsSkipped: 0, receptionSkipped: 0 };
      }),
      recapture: vi.fn(async (_db: Db, _deps: CaptureDeps, opts: { shouldStop: () => boolean }) => { stopSeen = opts.shouldStop(); return NO_RECAPTURE; }),
    });
    const r = await createHarvestRunners(f).s2.runRound(ctxOf(NODB));
    expect(stopSeen).toBe(true);
    expect(r.counters.circuit).toBe(1);
  });

  it("수동 회차([지금 실행])면 manual로 넘긴다 — 억제·포기를 무시하고 한 번 더 묻는다", async () => {
    const recapture = vi.fn(async () => NO_RECAPTURE);
    await createHarvestRunners(fns({ recapture })).s2.runRound({ ...ctxOf(NODB), manual: true } as JobCtx);
    expect(recapture).toHaveBeenCalledWith(NODB, expect.anything(), expect.objectContaining({ manual: true }));
  });

  it("다시 묻기가 던져도 회차는 산다 — 그 오류는 격리된 실패 하나(일시 실패가 아니면 partial이 아니다)", async () => {
    const f = fns({ recapture: vi.fn(async () => { throw new Error('relation "job_unit_failures" does not exist'); }) });
    const r = await createHarvestRunners(f).s2.runRound(ctxOf(NODB));
    expect(r).toMatchObject({ status: "ok", unitCount: 10, counters: expect.objectContaining({ recaptured: 0, failed: 1 }) });
  });

  it("hasWork — 포기 전의 포착 다시 묻기 대기도 할 일이다(다른 잡의 단위 실패는 세지 않는다)", async () => {
    const db = await createTestDb();
    const t = new Date();
    await db.insert(jobUnitFailures).values([
      { job: "s2", unitId: "capture:Ref A", failures: 1, lastFailedAt: t },
      { job: "s2", unitId: "capture:Ref B", failures: UNIT_FAILURE_GIVE_UP, lastFailedAt: t },
      { job: "note", unitId: "capture:Ref C", failures: 1, lastFailedAt: t },
    ]);
    expect(await HARVEST_RUNNERS.s2.hasWork(ctxOf(db))).toBe(1);
  });
});

describe("HARVEST_RUNNERS 형상 — Task 6 레지스트리가 그대로 펼친다(R15·R28)", () => {
  it("수확 7잡(2026-10-23 citations.snapshot) · hasWork + runRound만(runOne 없음 — 회차 잡)", () => {
    // 타입 핀: runners/types.ts의 JobRunners 한 벌을 만족한다(자체 형상 없음).
    const typed: Record<HarvestJobId, JobRunners> = HARVEST_RUNNERS;
    expect(Object.keys(typed)).toEqual(["cwc", "github", "conferences", "s2", "authors", "rebuild", "citations.snapshot"]);
    for (const [id, r] of Object.entries(typed)) {
      expect(typeof r.hasWork, id).toBe("function");
      expect(typeof r.runRound, id).toBe("function");
      expect("runOne" in r, id).toBe(false);
    }
  });
});

// 2026-10-23 혜성 3묶음 — 인용 수 스냅숏: 대상(shelved 아님 ∧ s2_id) 전부를 500편 묶음 요청으로 재어 이력 점만 찍는다(PGlite + batch 스파이).
describe("citations.snapshot — 인용 수 스냅숏", () => {
  const BATCH = 500;
  /** 대상 501편(s2-0000…s2-0500, 인용 수 7) + s2_id 없는 논문 1 + 지도에서 내린(shelved) 논문 1. */
  async function world() {
    const db = await createTestDb();
    await db.insert(papers).values(Array.from({ length: BATCH + 1 }, (_, i) => ({
      title: `P${i}`, s2Id: `s2-${String(i).padStart(4, "0")}`, citationCount: 7, mapStatus: "active" as const,
    })));
    await db.insert(papers).values([
      { title: "식별자 없음", citationCount: 7, mapStatus: "active" },
      { title: "내린 별", s2Id: "s2-shelved", citationCount: 7, mapStatus: "shelved" },
    ]);
    return db;
  }
  /** 응답: 인용 수 = 20 · s2-0003은 영향력 인용 수 5 · s2-0004는 응답에 없음(S2 미색인). */
  const answer = (ids: readonly string[]) => new Map(ids.filter((id) => id !== "s2-0004").map((id) => [id, {
    citationCount: 20, influentialCitationCount: id === "s2-0003" ? 5 : null, arxivId: null, openAccessPdfUrl: null,
  }]));

  it("500편 묶음으로 나눠 ⌈N/500⌉번 부르고(s2_id 없음·shelved 제외) 이력 점만 찍는다 — citation_count(재수확의 변경 감지 표지)는 그대로", async () => {
    const db = await world();
    const batch = vi.fn(async (ids: readonly string[]) => answer(ids));
    const r = createHarvestRunners(fns({ s2CountsBatch: batch }));
    expect(await r["citations.snapshot"].hasWork(ctxOf(db))).toBe(BATCH + 1);
    const out = await r["citations.snapshot"].runRound(ctxOf(db));
    expect(out).toEqual({
      status: "ok", unitCount: BATCH,
      counters: { targets: BATCH + 1, requests: 2, points: BATCH, influential: 1, missing: 1, failed: 0, retries: 0, news: 0 }, // news = 방금 혜성이 된 논문(지도에 선 논문만 — 여긴 없음)
    });
    expect(batch.mock.calls.map((c) => c[0].length)).toEqual([BATCH, 1]);
    const asked = batch.mock.calls.flatMap((c) => [...c[0]]);
    expect(asked).not.toContain("s2-shelved");
    expect(new Set(asked).size).toBe(BATCH + 1);
    const hist = await db.select().from(paperCitationHistory);
    expect(hist).toHaveLength(BATCH);
    expect(new Set(hist.map((h) => h.citationCount))).toEqual(new Set([20]));
    expect(hist[0].observedAt.getTime()).toBe(citationHistoryDay(new Date()).getTime());
    const rows = await db.select({ s2Id: papers.s2Id, c: papers.citationCount, inf: papers.influentialCitationCount }).from(papers);
    expect(new Set(rows.map((p) => p.c))).toEqual(new Set([7])); // 인용 수는 S2 재수확이 고친다(급증 소식·맥락 재요청의 "지난 값")
    expect(rows.filter((p) => p.inf != null)).toEqual([{ s2Id: "s2-0003", c: 7, inf: 5 }]);
    // 같은 날 다시 돌면 점은 덮어쓴다(늘지 않는다) · 영향력 인용 수는 같아 다시 쓰지 않는다
    const again = await r["citations.snapshot"].runRound(ctxOf(db));
    expect([again.counters.points, again.counters.influential]).toEqual([BATCH, 0]);
    expect(await db.select().from(paperCitationHistory)).toHaveLength(BATCH);
  });

  it("묶음 하나가 429로 던지면 그 묶음만 건너뛰고 partial + 사유 · 전부 결정적 실패면 failed · 대상 0이면 hasWork 0", async () => {
    const db = await world();
    let call = 0;
    const flaky = vi.fn(async (ids: readonly string[]) => {
      if (call++ === 0) throw new Error("Semantic Scholar 429: Too Many Requests");
      return answer(ids);
    });
    const p = await createHarvestRunners(fns({ s2CountsBatch: flaky }))["citations.snapshot"].runRound(ctxOf(db));
    expect(p.status).toBe("partial");
    expect(p.error).toContain("일시 실패 1건");
    expect(p.error).toContain("429");
    expect(p.counters).toMatchObject({ requests: 2, points: 1, failed: 1 });
    const bad = vi.fn(async () => { throw new Error("Semantic Scholar 400: bad ids"); });
    const f = await createHarvestRunners(fns({ s2CountsBatch: bad }))["citations.snapshot"].runRound(ctxOf(db));
    expect([f.status, f.counters.failed, f.counters.points]).toEqual(["failed", 2, 0]);
    expect(f.error).toContain("묶음 요청 2건 모두 실패");
    const empty = await createTestDb();
    expect(await HARVEST_RUNNERS["citations.snapshot"].hasWork(ctxOf(empty))).toBe(0);
  });
});
