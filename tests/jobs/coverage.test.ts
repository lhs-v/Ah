/**
 * 수확 잡 커버리지(src/jobs/coverage.ts) — 목표 최대 나이가 정본이고 회차 크기는 ⌈대상 × 주기 ÷ 목표⌉, 지연은 묵은 대상의 비율.
 * ① 순수 셋(roundSizeFor·coverageCycle·coverageState) ② loadCoverage의 대상·시각 술어가 각 수확기의 선택 술어와
 * 같은 모양인가(PGlite 작은 시드 — 어긋나면 운영 화면·홈 경보가 거짓말한다) ③ countTargets = loadCoverage의 targets(한 벌).
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import { createTestDb } from "../helpers/db";
import { authors, paperAuthors, paperRepos, papers, repoStats } from "@/db/schema";
import {
  COVERAGE_CACHE_TTL_MS, TARGET_MAX_AGE_DAYS, ageDays, countTargets, coverageCycle, coverageState, loadCoverage,
  resetCoverageCache, roundSizeFor, type Coverage,
} from "@/jobs/coverage";
import { authorProfileTargets } from "@/ingest/harvest";

const DAY = 86_400_000;
const NOW = new Date("2026-10-03T00:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * DAY);
const cov = (over: Partial<Coverage>): Coverage => ({
  job: "s2", targets: 10, oldestAt: ago(1), never: 0, stale: 0, targetDays: 10, roundSize: 1, budget: null, achievableDays: 10, ...over,
});

describe("목표 표", () => {
  it("s2 10 · cwc 14 · github 4 · authors 21일", () => {
    expect(TARGET_MAX_AGE_DAYS).toEqual({ s2: 10, cwc: 14, github: 4, authors: 21 });
    expect(roundSizeFor(96, TARGET_MAX_AGE_DAYS.cwc, 1)).toBe(7); // cwc 14(10-05): 96편이면 매일 7편
    expect(roundSizeFor(785, TARGET_MAX_AGE_DAYS.authors, 1)).toBe(38); // authors 21(12-02): 대상 785명이면 매일 38명(7일이던 동안 113명)
  });
});

describe("roundSizeFor", () => {
  it("대상 0이어도 1 · 95/10 → 10 · 96/7 → 14", () => {
    expect(roundSizeFor(0, 10)).toBe(1);
    expect(roundSizeFor(95, 10)).toBe(10);
    expect(roundSizeFor(96, 7)).toBe(14);
  });
  it("주기를 곱한다 — 7일마다 한 회차·대상 96·목표 7 → 96(한 회차가 이레치 몫) · 2일 주기 95/10 → 19", () => {
    expect(roundSizeFor(96, 7, 7)).toBe(96);
    expect(roundSizeFor(95, 10, 2)).toBe(19);
  });
});

describe("coverageCycle — 지킬 수 있는 나이와 원인(예산이 회차를 잘랐나)", () => {
  it("매일 한 회차: 예산 없으면 목표 · 97/50 → 회차 25 ≤ 50이라 목표 4 · 300/50 → 회차 75가 잘려 6(예산)", () => {
    expect(coverageCycle(97, 4, null)).toEqual({ achievableDays: 4, budgetBound: false });
    expect(coverageCycle(97, 4, 50)).toEqual({ achievableDays: 4, budgetBound: false });
    expect(coverageCycle(300, 4, 50)).toEqual({ achievableDays: 6, budgetBound: true });
    expect(coverageCycle(95, 10, null)).toEqual({ achievableDays: 10, budgetBound: false });
    expect(coverageCycle(0, 10, null)).toEqual({ achievableDays: 10, budgetBound: false });
  });
  it("주기 반영 — github 주기 3·대상 300·예산 50 → 6회차 × 3 = 18일(예산) · 97 → 2회차 × 3 = 6일(예산)", () => {
    expect(coverageCycle(300, 4, 50, 3)).toEqual({ achievableDays: 18, budgetBound: true });
    expect(coverageCycle(97, 4, 50, 3)).toEqual({ achievableDays: 6, budgetBound: true });
  });
  it("예산에 안 묶여도 주기가 길면 계단으로 목표를 넘는다(주기 탓) — s2 목표 10·주기 3·대상 300 → 회차 90 · 4회차 × 3 = 12일", () => {
    expect(coverageCycle(300, 10, null, 3)).toEqual({ achievableDays: 12, budgetBound: false });
    expect(coverageCycle(40, 4, 50, 3)).toEqual({ achievableDays: 6, budgetBound: false }); // 회차 30 ≤ 50
    expect(coverageCycle(70, 7, null, 7)).toEqual({ achievableDays: 7, budgetBound: false }); // 한 회차에 전부
  });
  it("authors도 같은 식이다(10-04 — 잡 예외 없음): 대상 123·목표 21 → 매일 6명, 한 바퀴 21일 · 주기 30이면 한 회차에 전부라 30일", () => {
    expect(roundSizeFor(123, TARGET_MAX_AGE_DAYS.authors, 1)).toBe(6);
    expect(roundSizeFor(246, TARGET_MAX_AGE_DAYS.authors, 1)).toBe(12); // 대상이 늘면 회차도 같이 커진다
    expect(coverageCycle(123, TARGET_MAX_AGE_DAYS.authors, null, 1)).toEqual({ achievableDays: 21, budgetBound: false });
    expect(coverageCycle(50, TARGET_MAX_AGE_DAYS.authors, null, 30)).toEqual({ achievableDays: 30, budgetBound: false });
  });
});

describe("coverageState — 묵은 대상의 비율(2개 이상 ∧ 대상의 1/10 이상)", () => {
  it("대상 0은 ok(수확 기록이 없어도)", () => {
    expect(coverageState(cov({ targets: 0, oldestAt: null, never: 0 }))).toBe("ok");
  });
  it("1개만 묵음 → ok(영구 실패 대상 하나로 경보가 꺼지지 않으면 안 된다) · 2개/10개 → stale · 2개/97개 → ok", () => {
    expect(coverageState(cov({ targets: 10, stale: 1, oldestAt: ago(40) }))).toBe("ok");
    expect(coverageState(cov({ targets: 10, stale: 2, oldestAt: ago(25) }))).toBe("stale");
    expect(coverageState(cov({ targets: 97, stale: 2, oldestAt: ago(25) }))).toBe("ok");
    expect(coverageState(cov({ targets: 97, stale: 10, oldestAt: ago(25) }))).toBe("stale"); // 10 × 10 ≥ 97
  });
  it("수확 기록이 하나도 없어도 ok — 미수확은 지연으로 세지 않는다(새 설치·수확 직전 경보 금지)", () => {
    expect(coverageState(cov({ never: 10, oldestAt: null, stale: 0 }))).toBe("ok");
  });
});

describe("ageDays — 올림(\"N일 전\" = N일까지 묵었다)", () => {
  it("20일 + 1분 → 21 · 정확히 20일 → 20 · 미래·같은 순간 → 0", () => {
    expect(ageDays(new Date(ago(20).getTime() - 60_000), NOW)).toBe(21);
    expect(ageDays(ago(20), NOW)).toBe(20);
    expect(ageDays(NOW, NOW)).toBe(0);
    expect(ageDays(new Date(NOW.getTime() + DAY), NOW)).toBe(0);
  });
});

describe("loadCoverage 캐시(COVERAGE_CACHE_TTL_MS — 홈 경보·/status/jobs 한 칸)", () => {
  it("5분 안에 두 번 부르면 질의는 한 번 · fresh면 다시 · TTL이 지나면 다시 · 다른 db와 섞이지 않는다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "A", s2Id: "s2-a", s2FetchedAt: ago(1) });
    const select = vi.spyOn(db, "select");
    const first = await loadCoverage(db, { now: NOW });
    const n = select.mock.calls.length;
    expect(n).toBeGreaterThan(0);
    await db.insert(papers).values({ title: "B", s2Id: "s2-b" }); // insert는 select가 아니다 — 셈에 끼지 않는다
    const again = await loadCoverage(db, { now: new Date(NOW.getTime() + COVERAGE_CACHE_TTL_MS - 1) });
    expect(select.mock.calls.length).toBe(n);
    expect(again).toBe(first);
    expect(again.s2.targets).toBe(1); // 캐시 값 — 방금 넣은 B를 아직 모른다
    const fresh = await loadCoverage(db, { now: NOW, fresh: true });
    expect(select.mock.calls.length).toBe(2 * n);
    expect(fresh.s2.targets).toBe(2);
    await loadCoverage(db, { now: new Date(NOW.getTime() + COVERAGE_CACHE_TTL_MS) }); // TTL 경계 = 만료
    expect(select.mock.calls.length).toBe(3 * n);
    const other = await createTestDb();
    expect((await loadCoverage(other, { now: NOW })).s2.targets).toBe(0);
    resetCoverageCache();
    await loadCoverage(db, { now: NOW });
    expect(select.mock.calls.length).toBe(4 * n);
  });
});

describe("loadCoverage — 수확기 선택 술어와 같은 모양", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("빈 DB — 네 잡 모두 대상 0 · 회차 1 · 지연 아님", async () => {
    const db = await createTestDb();
    const c = await loadCoverage(db, { now: NOW });
    expect(Object.keys(c)).toEqual(["s2", "cwc", "github", "authors"]);
    for (const job of ["s2", "cwc", "github", "authors"] as const) {
      expect(c[job]).toMatchObject({
        job, targets: 0, oldestAt: null, never: 0, stale: 0, roundSize: 1, targetDays: TARGET_MAX_AGE_DAYS[job],
      });
      expect(coverageState(c[job])).toBe("ok");
    }
  });

  it("s2 = s2_id 있는 논문만(폴백·식별자 없음 제외) · never = s2_fetched_at null · cwc = arxiv 있는 논문만", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { title: "폴백(arxiv만)", arxivId: "2401.00001", cwcFetchedAt: ago(3) },
      { title: "s2 미수확", s2Id: "s2-b" },
      { title: "s2 12일 전", s2Id: "s2-c", s2FetchedAt: ago(12), arxivId: "2401.00003" },
      { title: "s2 1일 전", s2Id: "s2-d", s2FetchedAt: ago(1) },
      { title: "s2 25일 전(두 배 넘김)", s2Id: "s2-e", s2FetchedAt: ago(25) },
      { title: "식별자 없음", s2FetchedAt: ago(30), cwcFetchedAt: ago(30) }, // 대상 밖 — 지연 수에도 안 낀다
    ]);
    const c = await loadCoverage(db, { now: NOW });
    expect(c.s2).toMatchObject({ targets: 4, never: 1, stale: 1, oldestAt: ago(25), roundSize: 1, budget: null, achievableDays: 10 });
    expect(c.cwc).toMatchObject({ targets: 2, never: 1, stale: 0, oldestAt: ago(3) });
    expect(await countTargets(db, "s2")).toBe(4);
    expect(await countTargets(db, "cwc")).toBe(2);
  });

  it("github = githubTargets 키 ↔ repo_stats(행 없음 = never · 대상 밖 행은 안 센다) · 예산 = githubBatchLimit", async () => {
    vi.stubEnv("GITHUB_TOKEN", "");
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await db.insert(paperRepos).values([
      { paperId: p.id, url: "https://g/a", owner: "o", name: "a", stars: 5, isOfficial: true },
      { paperId: p.id, url: "https://g/b", owner: "o", name: "b", stars: 50, isOfficial: false }, // 논문별 최다 스타
      { paperId: p.id, url: "https://g/c", owner: "o", name: "c", stars: 1, isOfficial: false },  // 대상 아님
    ]);
    await db.insert(repoStats).values([
      { repoKey: "o/a", stars: 5, fetchedAt: ago(2) },
      { repoKey: "o/c", stars: 1, fetchedAt: ago(40) }, // 대상 밖 — 가장 오래된 시각에 끼지 않는다
    ]);
    const c = await loadCoverage(db, { now: NOW });
    expect(c.github).toMatchObject({ targets: 2, never: 1, stale: 0, oldestAt: ago(2), budget: 50, achievableDays: 4 });
    expect(await countTargets(db, "github")).toBe(2);
  });

  it("authors = authorProfileTargets id ↔ author_fetched_at", async () => {
    const db = await createTestDb();
    const ps = await db.insert(papers).values([{ title: "P0" }, { title: "P1" }, { title: "P2" }]).returning();
    const [a, b] = await db.insert(authors).values([
      { name: "three", slug: "three", s2AuthorId: "s2-three", authorFetchedAt: ago(45) }, // 45일 > 2 × 21일
      { name: "one", slug: "one", s2AuthorId: "s2-one" },          // Top 저자(작은 서재라 상위 10 안) — 미수확
      { name: "nos2", slug: "nos2", authorFetchedAt: ago(50) },    // s2 없음 — 대상 아님
    ]).returning();
    for (const [i, p] of ps.entries()) await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: i });
    await db.insert(paperAuthors).values({ paperId: ps[0].id, authorId: b.id, position: 9 });
    const targets = await authorProfileTargets(db);
    const c = await loadCoverage(db, { now: NOW });
    expect(c.authors).toMatchObject({ targets: targets.size, never: 1, stale: 1, oldestAt: ago(45), roundSize: 1, achievableDays: 21 }); // ⌈2 ÷ 21⌉ — 다른 잡과 같은 식
    expect(targets.size).toBe(2);
    expect(await countTargets(db, "authors")).toBe(targets.size);
  });
});
