import { describe, it, expect, vi } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperRepos, repoStats } from "@/db/schema";
import { rotateSnapshot, harvestGithubStats, githubTargets } from "@/ingest/github";
import { eq } from "drizzle-orm";

const H = 3600_000;

describe("rotateSnapshot — 2점 롤링 창 (07-17i)", () => {
  it("이전 스냅숏이 없으면 velocity null(부트스트랩)", () => {
    const r = rotateSnapshot(null, 100, new Date(10 * H));
    expect(r).toMatchObject({ stars: 100, prevStars: null, starsPerHour: null });
  });
  it("1시간 이상 지났으면 회전하고 스타/시간을 계산한다", () => {
    const prev = { stars: 100, fetchedAt: new Date(0), prevStars: null, prevFetchedAt: null, starsPerHour: null };
    const r = rotateSnapshot(prev, 148, new Date(24 * H)); // 24h 동안 +48 → 2.0/h
    expect(r.prevStars).toBe(100);
    expect(r.stars).toBe(148);
    expect(r.starsPerHour).toBeCloseTo(2.0, 5);
  });
  it("1시간 미만 재실행은 회전 없이 현재값만 갱신(0-창 발산 방지)", () => {
    const prev = { stars: 100, fetchedAt: new Date(0), prevStars: 90, prevFetchedAt: new Date(-24 * H), starsPerHour: 0.5 };
    const r = rotateSnapshot(prev, 101, new Date(0.5 * H));
    expect(r.prevStars).toBe(90);       // prev 유지
    expect(r.stars).toBe(101);          // 현재만 갱신
    expect(r.starsPerHour).toBe(0.5);   // 속도 유지
  });
});

describe("githubTargets — 측정 대상 선정(공식 ∪ 논문별 top1)", () => {
  it("공식 레포와 논문별 최다 스타 레포를 중복 없이 뽑는다", async () => {
    const db = await createTestDb();
    const [p1] = await db.insert(papers).values({ title: "P1" }).returning();
    const [p2] = await db.insert(papers).values({ title: "P2" }).returning();
    await db.insert(paperRepos).values([
      { paperId: p1.id, url: "u1", owner: "a", name: "official", stars: 10, isOfficial: true },
      { paperId: p1.id, url: "u2", owner: "b", name: "big", stars: 999, isOfficial: false }, // top1
      { paperId: p2.id, url: "u3", owner: "a", name: "official", stars: 10, isOfficial: true }, // 중복 키
      { paperId: p2.id, url: "u4", owner: "c", name: "small", stars: 1, isOfficial: false },
    ]);
    const keys = await githubTargets(db);
    expect(keys.sort()).toEqual(["a/official", "b/big"].sort());
    // p2의 top1은 a/official(10 > 1) — c/small은 대상 아님
  });
});

describe("harvestGithubStats — 배치·상한·레이트 중단", () => {
  it("stale 우선으로 limit만큼 처리하고 스냅숏을 기록한다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await db.insert(paperRepos).values([
      { paperId: p.id, url: "u1", owner: "x", name: "r1", stars: 5, isOfficial: true },
      { paperId: p.id, url: "u2", owner: "y", name: "r2", stars: 9, isOfficial: false },
    ]);
    // r2는 이미 최근 스냅숏 보유 — r1(null fetchedAt)이 우선.
    await db.insert(repoStats).values({ repoKey: "y/r2", stars: 9, fetchedAt: new Date() });
    const fetchRepo = vi.fn(async () => ({ stars: 42, pushedAt: null, rateRemaining: 50 }));
    const report = await harvestGithubStats(db, { fetchRepo }, 1);
    expect(report.done).toBe(1);
    expect(fetchRepo).toHaveBeenCalledWith("x/r1");
    const [row] = await db.select().from(repoStats).where(eq(repoStats.repoKey, "x/r1"));
    expect(row.stars).toBe(42);
    expect(row.starsPerHour).toBeNull(); // 부트스트랩
  });

  it("rateRemaining이 임계 미만이면 중단하고 보고한다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await db.insert(paperRepos).values([
      { paperId: p.id, url: "u1", owner: "x", name: "r1", stars: 5, isOfficial: true },
      { paperId: p.id, url: "u2", owner: "y", name: "r2", stars: 9, isOfficial: true },
    ]);
    const fetchRepo = vi.fn(async () => ({ stars: 1, pushedAt: null, rateRemaining: 3 })); // 임계(5) 미만
    const report = await harvestGithubStats(db, { fetchRepo }, 10);
    expect(report.done).toBe(1);          // 첫 응답 처리 후
    expect(report.rateStopped).toBe(true); // 잔여 예산 부족으로 중단
    expect(fetchRepo).toHaveBeenCalledTimes(1);
  });

  it("404(null)는 스킵 집계 — 스냅숏 미기록", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await db.insert(paperRepos).values({ paperId: p.id, url: "u", owner: "gone", name: "repo", stars: 1, isOfficial: true });
    const fetchRepo = vi.fn(async () => null);
    const report = await harvestGithubStats(db, { fetchRepo }, 10);
    expect(report.done).toBe(0);
    expect(report.skipped).toBe(1);
    expect(await db.select().from(repoStats)).toHaveLength(0);
  });
});
