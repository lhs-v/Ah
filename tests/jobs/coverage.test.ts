/**
 * 수확 잡 커버리지(src/jobs/coverage.ts) — 목표 최대 나이가 정본이고 회차 크기는 ⌈대상 ÷ 목표⌉.
 * ① 순수 셋(roundSizeFor·achievableDaysFor·coverageState) ② loadCoverage의 대상·시각 술어가 각 수확기의 선택 술어와
 * 같은 모양인가(PGlite 작은 시드 — 어긋나면 운영 화면·홈 경보가 거짓말한다) ③ countTargets = loadCoverage의 targets(한 벌).
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import { createTestDb } from "../helpers/db";
import { authors, paperAuthors, paperRepos, papers, repoStats } from "@/db/schema";
import {
  COVERAGE_CACHE_TTL_MS, TARGET_MAX_AGE_DAYS, achievableDaysFor, countTargets, coverageState, loadCoverage,
  resetCoverageCache, roundSizeFor, type Coverage,
} from "@/jobs/coverage";
import { authorProfileTargets } from "@/ingest/harvest";

const DAY = 86_400_000;
const NOW = new Date("2026-10-03T00:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * DAY);
const cov = (over: Partial<Coverage>): Coverage => ({
  job: "s2", targets: 10, oldestAt: ago(1), never: 0, targetDays: 10, roundSize: 1, budget: null, achievableDays: 10, ...over,
});

describe("목표 표", () => {
  it("s2 10 · cwc 7 · github 4 · authors 7일", () => {
    expect(TARGET_MAX_AGE_DAYS).toEqual({ s2: 10, cwc: 7, github: 4, authors: 7 });
  });
});

describe("roundSizeFor", () => {
  it("대상 0이어도 1 · 95/10 → 10 · 96/7 → 14", () => {
    expect(roundSizeFor(0, 10)).toBe(1);
    expect(roundSizeFor(95, 10)).toBe(10);
    expect(roundSizeFor(96, 7)).toBe(14);
  });
});

describe("achievableDaysFor", () => {
  it("예산 없으면 목표 · 97/50 → max(4, 2) = 4 · 300/50 → 6", () => {
    expect(achievableDaysFor(97, 4, null)).toBe(4);
    expect(achievableDaysFor(97, 4, 50)).toBe(4);
    expect(achievableDaysFor(300, 4, 50)).toBe(6);
  });
});

describe("coverageState", () => {
  it("대상 0은 ok(수확 기록이 없어도)", () => {
    expect(coverageState(cov({ targets: 0, oldestAt: null, never: 0 }), NOW)).toBe("ok");
  });
  it("가장 오래된 수확 21일 전 / 목표 10 → stale · 20일 전(정확히 두 배)은 ok", () => {
    expect(coverageState(cov({ oldestAt: ago(21) }), NOW)).toBe("stale");
    expect(coverageState(cov({ oldestAt: ago(20) }), NOW)).toBe("ok");
  });
  it("아직 안 본 대상이 있어도 가장 오래된 수확이 두 배 안이면 ok", () => {
    expect(coverageState(cov({ never: 3, oldestAt: ago(15) }), NOW)).toBe("ok");
  });
  it("수확 기록이 하나도 없어도 ok — 미수확은 수확기가 먼저 뽑으므로 지연이 아니다(새 설치·수확 직전 경보 금지)", () => {
    expect(coverageState(cov({ never: 10, oldestAt: null }), NOW)).toBe("ok");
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
      expect(c[job]).toMatchObject({ job, targets: 0, oldestAt: null, never: 0, roundSize: 1, targetDays: TARGET_MAX_AGE_DAYS[job] });
      expect(coverageState(c[job], NOW)).toBe("ok");
    }
  });

  it("s2 = s2_id 있는 논문만(폴백·식별자 없음 제외) · never = s2_fetched_at null · cwc = arxiv 있는 논문만", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { title: "폴백(arxiv만)", arxivId: "2401.00001", cwcFetchedAt: ago(3) },
      { title: "s2 미수확", s2Id: "s2-b" },
      { title: "s2 12일 전", s2Id: "s2-c", s2FetchedAt: ago(12), arxivId: "2401.00003" },
      { title: "s2 1일 전", s2Id: "s2-d", s2FetchedAt: ago(1) },
      { title: "식별자 없음", s2FetchedAt: ago(30), cwcFetchedAt: ago(30) },
    ]);
    const c = await loadCoverage(db, { now: NOW });
    expect(c.s2).toMatchObject({ targets: 3, never: 1, oldestAt: ago(12), roundSize: 1, budget: null, achievableDays: 10 });
    expect(c.cwc).toMatchObject({ targets: 2, never: 1, oldestAt: ago(3) });
    expect(await countTargets(db, "s2")).toBe(3);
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
    expect(c.github).toMatchObject({ targets: 2, never: 1, oldestAt: ago(2), budget: 50, achievableDays: 4 });
    expect(await countTargets(db, "github")).toBe(2);
  });

  it("authors = authorProfileTargets id ↔ author_fetched_at", async () => {
    const db = await createTestDb();
    const ps = await db.insert(papers).values([{ title: "P0" }, { title: "P1" }, { title: "P2" }]).returning();
    const [a, b] = await db.insert(authors).values([
      { name: "three", slug: "three", s2AuthorId: "s2-three", authorFetchedAt: ago(9) },
      { name: "one", slug: "one", s2AuthorId: "s2-one" },          // Top 저자(작은 서재라 상위 10 안) — 미수확
      { name: "nos2", slug: "nos2", authorFetchedAt: ago(50) },    // s2 없음 — 대상 아님
    ]).returning();
    for (const [i, p] of ps.entries()) await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: i });
    await db.insert(paperAuthors).values({ paperId: ps[0].id, authorId: b.id, position: 9 });
    const targets = await authorProfileTargets(db);
    const c = await loadCoverage(db, { now: NOW });
    expect(c.authors).toMatchObject({ targets: targets.size, never: 1, oldestAt: ago(9) });
    expect(targets.size).toBe(2);
    expect(await countTargets(db, "authors")).toBe(targets.size);
  });
});
