/**
 * 수확 잡 6종 러너(실행 구조 리뉴얼 §2 · Task 5) — 외부 API는 HarvestFns 목으로 막고 판정만 본다.
 * ok/partial/failed: 격리된 실패 중 **일시적인 것**(429·5xx·네트워크)만 partial(백오프 없이 다음 틱),
 * 결정적 실패는 counters.failed로만 남기고 ok, 스텝 전체가 던지면 failed(runRound는 던지지 않는다).
 * hasWork: cwc·github·conferences·rebuild는 1(주기만), s2 = 폴백 논문 + 낡은 논문 수, authors = 대상 수(PGlite).
 * counters 키는 판정 R36 표(Task 8 요약이 그대로 읽는다) — ok 케이스가 잡마다 키 전부를 toEqual로 핀한다.
 * 레지스트리(src/jobs/registry.ts)는 이 태스크 시점에 없다 — 배선 핀은 Task 6 registry.test ④ 몫(R29).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, authors, paperAuthors } from "@/db/schema";
import type { Db } from "@/db/client";
import {
  createHarvestRunners, HARVEST_RUNNERS, isTransientHarvestError, partialReason,
  type HarvestFns,
} from "@/jobs/runners/harvest";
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
  fallbackProvider: null, fallbackModel: null, fallbackEffort: null, manualRequestedAt: null,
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
    s2Batch: vi.fn(async () => ({ done: 8, skipped: 0, missing: 1, failed: [], remaining: 0, refsSkipped: 5, receptionSkipped: 3 })),
    seedAliases: vi.fn(async () => ({})),
    authorDeps: { details: vi.fn(async () => null), papers: vi.fn(async () => ({ items: [], truncated: false })) },
    authors: vi.fn(async () => 4),
    rebuild: vi.fn(async () => ({
      auto: 10, pending: 2, skippedSameMonth: 0, s2Only: 1, removedStale: 0,
      tierChanged: 0, gradeChanged: 0, zeroMentionPairs: 3, unrecognizedStyle: ["x"],
    })),
    s2Retries: { reset: vi.fn(), count: vi.fn(() => 0) },
    ...over,
  };
}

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
    expect(await r.s2.runRound(ctx)).toEqual({ status: "ok", unitCount: 10, counters: { filled: 2, done: 8, skipped: 0, missing: 1, failed: 0, remaining: 0, retries: 0, refsSkipped: 5, receptionSkipped: 3 } });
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
    expect(vi.mocked(f.s2Batch)).toHaveBeenCalledWith(NODB, JOB_META.s2.defaults.intervalDays);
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
      authorDeps: { details: vi.fn(async () => { throw new Error(msg); }), papers: vi.fn(async () => ({ items: [], truncated: false })) },
      // 실물 harvestAuthorProfiles처럼 개별 실패를 삼키는 목 — 러너가 deps 감싸기로 실패를 봐야 한다.
      authors: vi.fn(async (_db: Db, deps: AuthorHarvestDeps) => { await deps.details("s2-a").catch(() => null); return 0; }),
    });
    const a = await createHarvestRunners(throwing("Semantic Scholar 429: x")).authors.runRound(ctxOf(NODB));
    expect([a.status, a.counters]).toEqual(["partial", { updated: 0, failed: 1, retries: 0 }]);
    const b = await createHarvestRunners(throwing("bad json")).authors.runRound(ctxOf(NODB));
    expect([b.status, b.counters]).toEqual(["ok", { updated: 0, failed: 1, retries: 0 }]);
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
  it("s2 = 폴백 논문(s2Id null ∧ arxivId) + s2Id 있고 s2FetchedAt이 null이거나 intervalDays보다 낡은 논문", async () => {
    const db = await createTestDb();
    const now = Date.now();
    await db.insert(papers).values([
      { title: "A 폴백", arxivId: "2401.00001" },
      { title: "F 폴백(최근 시도)", arxivId: "2401.00002", s2FetchedAt: new Date(now) },
      { title: "B 미수확", s2Id: "s2-b" },
      { title: "C 신선", s2Id: "s2-c", s2FetchedAt: new Date(now) },
      { title: "D 10일 전", s2Id: "s2-d", s2FetchedAt: new Date(now - 10 * DAY) },
      { title: "E 식별자 없음" },
    ]);
    expect(await HARVEST_RUNNERS.s2.hasWork(ctxOf(db))).toBe(4);                     // A·F·B·D
    expect(await HARVEST_RUNNERS.s2.hasWork(ctxOf(db, { intervalDays: 14 }))).toBe(3); // D 빠짐
  });
  it("authors = 프로필 대상 수(authorProfileTargets와 같은 술어) — 비면 0", async () => {
    const db = await createTestDb();
    expect(await HARVEST_RUNNERS.authors.hasWork(ctxOf(db))).toBe(0);
    const ps = await db.insert(papers).values([{ title: "P0" }, { title: "P1" }, { title: "P2" }]).returning();
    const [a] = await db.insert(authors).values({ name: "one", slug: "one", s2AuthorId: "s2-one" }).returning();
    for (const [i, p] of ps.entries()) await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: i });
    expect(await HARVEST_RUNNERS.authors.hasWork(ctxOf(db))).toBe(1);
    expect((await authorProfileTargets(db)).get(a.id)).toBe("s2-one");
  });
});

describe("HARVEST_RUNNERS 형상 — Task 6 레지스트리가 그대로 펼친다(R15·R28)", () => {
  it("수확 6잡 · hasWork + runRound만(runOne 없음 — 회차 잡)", () => {
    // 타입 핀: runners/types.ts의 JobRunners 한 벌을 만족한다(자체 형상 없음).
    const typed: Record<HarvestJobId, JobRunners> = HARVEST_RUNNERS;
    expect(Object.keys(typed)).toEqual(["cwc", "github", "conferences", "s2", "authors", "rebuild"]);
    for (const [id, r] of Object.entries(typed)) {
      expect(typeof r.hasWork, id).toBe("function");
      expect(typeof r.runRound, id).toBe("function");
      expect("runOne" in r, id).toBe(false);
    }
  });
});
