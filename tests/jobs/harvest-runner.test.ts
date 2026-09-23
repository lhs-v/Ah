/**
 * 수확 잡 6종 러너(실행 구조 리뉴얼 §2 · Task 5) — 외부 API는 HarvestFns 목으로 막고 판정만 본다.
 * ok/partial/failed: 격리된 실패 중 **일시적인 것**(429·5xx·네트워크)만 partial(백오프 없이 다음 틱),
 * 결정적 실패는 counters.failed로만 남기고 ok, 스텝 전체가 던지면 failed(runRound는 던지지 않는다).
 * hasWork: cwc·github·conferences·rebuild는 1(주기만), s2 = 폴백 논문 + 낡은 논문 수, authors = 대상 수(PGlite).
 * counters 키는 판정 R36 표(Task 8 요약이 그대로 읽는다) — ok 케이스가 잡마다 키 전부를 toEqual로 핀한다.
 * 레지스트리(src/jobs/registry.ts)는 이 태스크 시점에 없다 — 배선 핀은 Task 6 registry.test ④ 몫(R29).
 */
import { describe, it, expect, vi } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, authors, paperAuthors } from "@/db/schema";
import type { Db } from "@/db/client";
import {
  createHarvestRunners, HARVEST_RUNNERS, isTransientHarvestError, partialReason,
  type HarvestFns,
} from "@/jobs/runners/harvest";
import { authorProfileTargets, type AuthorHarvestDeps } from "@/ingest/harvest";
import type { HarvestJobId, JobCtx, JobRunners } from "@/jobs/runners/types";
import type { EffectiveJobPolicy } from "@/jobs/policy";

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
    github: vi.fn(async () => ({ targets: 10, done: 10, skipped: 0, rateStopped: false, rateRemaining: 40 })),
    conferences: vi.fn(async () => ({ conferences: 4, scanned: ["iclr-2026"], deferred: 0, matched: 7, labeled: 5, unlabeled: 2, retried: 1, errors: [] })),
    s2Fill: vi.fn(async () => 2),
    s2Batch: vi.fn(async () => ({ done: 8, skipped: 0, failed: [], remaining: 0 })),
    seedAliases: vi.fn(async () => ({})),
    authorDeps: { details: vi.fn(async () => null), papers: vi.fn(async () => ({ items: [], truncated: false })) },
    authors: vi.fn(async () => 4),
    rebuild: vi.fn(async () => ({
      auto: 10, pending: 2, skippedSameMonth: 0, s2Only: 1, removedStale: 0,
      tierChanged: 0, gradeChanged: 0, zeroMentionPairs: 3, unrecognizedStyle: ["x"],
    })),
    ...over,
  };
}

describe("harvest runRound — 전부 성공이면 ok", () => {
  it("6잡 모두 ok · 카운터·단위 수는 현행 리포트에서(counters 키 표 R36 — 값은 전부 숫자)", async () => {
    const f = fns();
    const r = createHarvestRunners(f);
    const ctx = ctxOf(NODB);
    expect(await r.cwc.runRound(ctx)).toEqual({ status: "ok", unitCount: 3, counters: { done: 3, skipped: 0, failed: 0, remaining: 5, benchmarks: 1, links: 2 } });
    expect(await r.github.runRound(ctx)).toEqual({ status: "ok", unitCount: 10, counters: { targets: 10, done: 10, skipped: 0, rateStopped: 0 } });
    expect(await r.conferences.runRound(ctx)).toEqual({
      status: "ok", unitCount: 2,
      counters: { conferences: 4, scanned: 1, deferred: 0, matched: 7, labeled: 5, unlabeled: 2, retried: 1, errors: 0 },
    });
    expect(await r.s2.runRound(ctx)).toEqual({ status: "ok", unitCount: 10, counters: { filled: 2, done: 8, skipped: 0, failed: 0, remaining: 0 } });
    expect(await r.authors.runRound(ctx)).toEqual({ status: "ok", unitCount: 4, counters: { updated: 4, failed: 0 } });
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
});

describe("harvest runRound — 부분 실패는 partial(일시적인 것만)", () => {
  it("s2 429 → partial + 사유", async () => {
    const r = createHarvestRunners(fns({ s2Batch: vi.fn(async () => ({ done: 7, skipped: 0, failed: [{ id: "p1", error: "Error: Semantic Scholar 429: slow down" }], remaining: 0 })) }));
    const out = await r.s2.runRound(ctxOf(NODB));
    expect(out.status).toBe("partial");
    expect(out.error).toContain("일시 실패 1건");
    expect(out.error).toContain("429");
    expect(out.counters.failed).toBe(1);
  });
  it("s2 결정적 실패(no s2Id)는 ok — 매 틱 같은 실패로 외부 API를 두드리지 않는다", async () => {
    const r = createHarvestRunners(fns({ s2Batch: vi.fn(async () => ({ done: 7, skipped: 0, failed: [{ id: "p1", error: "Error: no s2Id" }], remaining: 0 })) }));
    const out = await r.s2.runRound(ctxOf(NODB));
    expect([out.status, out.counters.failed, out.error]).toEqual(["ok", 1, undefined]);
  });
  it("cwc 네트워크(fetch failed) → partial", async () => {
    const r = createHarvestRunners(fns({ cwcBatch: vi.fn(async () => ({ done: 2, skipped: 0, failed: [{ id: "p", error: "TypeError: fetch failed" }], remaining: 1 })) }));
    expect((await r.cwc.runRound(ctxOf(NODB))).status).toBe("partial");
  });
  it("conferences 5xx → partial", async () => {
    const r = createHarvestRunners(fns({ conferences: vi.fn(async () => ({ conferences: 4, scanned: [], deferred: 0, matched: 0, labeled: 0, unlabeled: 0, retried: 0, errors: ["iclr-2026 sha: Error: HF 503 unavailable"] })) }));
    const out = await r.conferences.runRound(ctxOf(NODB));
    expect([out.status, out.counters.errors]).toEqual(["partial", 1]);
  });
  it("github 한도 근접 중단(rateStopped) → partial", async () => {
    const r = createHarvestRunners(fns({ github: vi.fn(async () => ({ targets: 105, done: 45, skipped: 0, rateStopped: true, rateRemaining: 4 })) }));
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
    expect([a.status, a.counters]).toEqual(["partial", { updated: 0, failed: 1 }]);
    const b = await createHarvestRunners(throwing("bad json")).authors.runRound(ctxOf(NODB));
    expect([b.status, b.counters]).toEqual(["ok", { updated: 0, failed: 1 }]);
  });
  it("스텝 전체가 던지면 failed — runRound는 던지지 않는다", async () => {
    const r = createHarvestRunners(fns({ cwcBatch: vi.fn(async () => { throw new Error("CWC 403: UA"); }) }));
    await expect(r.cwc.runRound(ctxOf(NODB))).resolves.toEqual({ status: "failed", unitCount: 0, counters: {}, error: "CWC 403: UA" });
  });
  it.each([
    ["Error: Semantic Scholar 429: x", true], ["TypeError: fetch failed", true], ["Error: HF 503", true],
    ["ETIMEDOUT", true], ["The operation timed out", true], ["Error: no s2Id", false], ["CWC 404: gone", false],
  ])("isTransientHarvestError(%s) = %s", (msg, want) => {
    expect(isTransientHarvestError(msg)).toBe(want);
  });
  it("partialReason — 일시적인 것이 없으면 null", () => {
    expect(partialReason(["Error: no s2Id"])).toBeNull();
    expect(partialReason(["Error: no s2Id", "TypeError: fetch failed"])).toBe("일시 실패 1건 — TypeError: fetch failed");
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
