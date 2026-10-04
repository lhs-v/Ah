import { describe, it, expect, vi, afterEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperRepos, repoStarHistory, repoStats } from "@/db/schema";
import { rotateSnapshot, harvestGithubStats, githubTargets, ghFetchRepo } from "@/ingest/github";
import { asc, eq } from "drizzle-orm";

const H = 3600_000;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ghFetchRepo — 응답 분류(결정적 gone · 일시 null · 성공) · 전역 fetch 스텁(semantic-scholar.test 관례)", () => {
  const status = (code: number, body = "{}") => vi.fn(async () => new Response(body, { status: code }));
  it("404·451(삭제·법적 차단)은 { gone: true }", async () => {
    for (const code of [404, 451]) {
      vi.stubGlobal("fetch", status(code));
      expect(await ghFetchRepo("o/r")).toEqual({ gone: true });
    }
  });
  it("403(레이트)·503(서버)·fetch가 던짐(네트워크)·stargazers_count 없는 200은 null(일시 — 시각을 안 찍는다)", async () => {
    for (const code of [403, 503]) {
      vi.stubGlobal("fetch", status(code));
      expect(await ghFetchRepo("o/r")).toBeNull();
    }
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    expect(await ghFetchRepo("o/r")).toBeNull();
    // 시간 초과(30초 상한 — 10-04)도 fetch가 던지는 같은 경로다.
    const timedOut = vi.fn(async () => { throw Object.assign(new Error("aborted due to timeout"), { name: "TimeoutError" }); });
    vi.stubGlobal("fetch", timedOut);
    expect(await ghFetchRepo("o/r")).toBeNull();
    expect((timedOut.mock.calls[0] as unknown as [string, RequestInit])[1].signal).toBeInstanceOf(AbortSignal);
    vi.stubGlobal("fetch", status(200, JSON.stringify({ name: "r" })));
    expect(await ghFetchRepo("o/r")).toBeNull();
  });
  it("200 + stargazers_count면 별·pushedAt·남은 레이트", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ stargazers_count: 12, pushed_at: "2026-10-01T00:00:00Z" }),
      { status: 200, headers: { "x-ratelimit-remaining": "41" } },
    )));
    expect(await ghFetchRepo("o/r")).toEqual({ stars: 12, pushedAt: "2026-10-01T00:00:00Z", rateRemaining: 41 });
  });
});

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

  it("일시 실패(null — 403 레이트·5xx·네트워크)는 스킵 집계 — 스냅숏 미기록·다음 회차가 다시 머리에서 집는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await db.insert(paperRepos).values([
      { paperId: p.id, url: "u", owner: "flaky", name: "repo", stars: 1, isOfficial: true },
      { paperId: p.id, url: "u2", owner: "ok", name: "repo", stars: 1, isOfficial: true },
    ]);
    await db.insert(repoStats).values({ repoKey: "ok/repo", stars: 9, fetchedAt: new Date("2020-01-01") });
    const fetchRepo = vi.fn(async () => null);
    const report = await harvestGithubStats(db, { fetchRepo }, 1);
    expect([report.done, report.skipped, report.gone]).toEqual([0, 1, 0]);
    expect(await db.select().from(repoStats).where(eq(repoStats.repoKey, "flaky/repo"))).toHaveLength(0);
    expect(await db.select().from(repoStarHistory)).toHaveLength(0); // 이력 점도 없음
    await harvestGithubStats(db, { fetchRepo }, 1);
    expect(fetchRepo.mock.calls.map((c) => (c as unknown[])[0])).toEqual(["flaky/repo", "flaky/repo"]);
  });

  it("사라진 레포({ gone } — 404·451): 행이 없으면 별 0으로 넣고, 있으면 별은 두고 시각·gone_at을 찍고 속도·prev를 비운다 — 이력 점 없음·다음 회차 머리에서 빠진다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await db.insert(paperRepos).values([
      { paperId: p.id, url: "u1", owner: "new", name: "gone", stars: 1, isOfficial: true },
      { paperId: p.id, url: "u2", owner: "old", name: "gone", stars: 1, isOfficial: true },
      { paperId: p.id, url: "u3", owner: "ok", name: "repo", stars: 1, isOfficial: true },
    ]);
    const t0 = new Date(Date.UTC(2026, 9, 1, 3));
    const prev = { stars: 50, fetchedAt: new Date(t0.getTime() - 48 * H), prevStars: 40, prevFetchedAt: new Date(t0.getTime() - 96 * H), starsPerHour: 0.2 };
    await db.insert(repoStats).values({ repoKey: "old/gone", ...prev });
    await db.insert(repoStats).values({ repoKey: "ok/repo", stars: 9, fetchedAt: new Date(t0.getTime() - 24 * H) });
    const fetchRepo = vi.fn(async (key: string) => (key.endsWith("/gone") ? { gone: true as const } : { stars: 10, pushedAt: null, rateRemaining: 50 }));

    const first = await harvestGithubStats(db, { fetchRepo }, 2, t0);
    expect([first.done, first.gone, first.skipped, first.points]).toEqual([0, 2, 0, 0]);
    const [neverSeen] = await db.select().from(repoStats).where(eq(repoStats.repoKey, "new/gone"));
    expect(neverSeen).toMatchObject({ stars: 0, fetchedAt: t0, goneAt: t0, prevStars: null, starsPerHour: null });
    const [seen] = await db.select().from(repoStats).where(eq(repoStats.repoKey, "old/gone"));
    // 별은 그대로 · 속도·prev는 비운다(사라진 레포가 크는 혜성으로 읽히지 않게)
    expect(seen).toMatchObject({ stars: 50, fetchedAt: t0, goneAt: t0, prevStars: null, prevFetchedAt: null, starsPerHour: null });
    expect(await db.select().from(repoStarHistory)).toHaveLength(0);

    const second = await harvestGithubStats(db, { fetchRepo }, 1, new Date(t0.getTime() + H));
    expect(fetchRepo.mock.calls.at(-1)?.[0]).toBe("ok/repo"); // 사라진 둘은 머리에서 빠졌다
    expect(second.done).toBe(1);
  });

  it("사라졌다 돌아온 레포는 부트스트랩(속도·prev null)·gone_at null — 별 0이나 멈춘 창에서 회전하면 속도가 튄다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await db.insert(paperRepos).values([
      { paperId: p.id, url: "u1", owner: "back", name: "seen", stars: 1, isOfficial: true },
      { paperId: p.id, url: "u2", owner: "back", name: "never", stars: 1, isOfficial: true },
    ]);
    const t0 = new Date(Date.UTC(2026, 9, 1, 3));
    await db.insert(repoStats).values({ repoKey: "back/seen", stars: 50, fetchedAt: new Date(t0.getTime() - 48 * H), prevStars: 40, prevFetchedAt: new Date(t0.getTime() - 96 * H), starsPerHour: 0.2 });
    let gone = true;
    const fetchRepo = vi.fn(async () => (gone ? { gone: true as const } : { stars: 900, pushedAt: null, rateRemaining: 50 }));

    await harvestGithubStats(db, { fetchRepo }, 10, t0); // 둘 다 사라짐 — back/never는 별 0 행이 생긴다
    gone = false;
    const t1 = new Date(t0.getTime() + 48 * H);
    const back = await harvestGithubStats(db, { fetchRepo }, 10, t1);
    expect(back.done).toBe(2);
    for (const key of ["back/seen", "back/never"]) {
      const [row] = await db.select().from(repoStats).where(eq(repoStats.repoKey, key));
      expect(row).toMatchObject({ stars: 900, fetchedAt: t1, goneAt: null, prevStars: null, prevFetchedAt: null, starsPerHour: null });
    }
    // 돌아온 회차에는 이력 점이 남는다(gone 회차는 점이 없어 마지막 점이 오래됐다 — dueForPoint는 gone 여부와 무관)
    expect((await db.select().from(repoStarHistory)).map((h) => [h.repoKey, h.stars]).sort()).toEqual([["back/never", 900], ["back/seen", 900]]);
    // 그 다음 정상 회차는 돌아온 뒤의 창으로 속도를 잰다
    const t2 = new Date(t1.getTime() + 10 * H);
    await harvestGithubStats(db, { fetchRepo }, 10, t2);
    const [again] = await db.select().from(repoStats).where(eq(repoStats.repoKey, "back/seen"));
    expect([again.prevStars, again.starsPerHour]).toEqual([900, 0]);
  });

  it("이력 점(0061): 첫 수확에 레포마다 한 점 · 24시간 안 재수확은 점 없음 · 하루 뒤 둘째 점", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await db.insert(paperRepos).values([
      { paperId: p.id, url: "u1", owner: "x", name: "r1", stars: 5, isOfficial: true },
      { paperId: p.id, url: "u2", owner: "y", name: "r2", stars: 9, isOfficial: true },
    ]);
    let stars = 100;
    const fetchRepo = vi.fn(async () => ({ stars, pushedAt: null, rateRemaining: 50 }));
    const t0 = new Date(Date.UTC(2026, 9, 1, 3));

    const first = await harvestGithubStats(db, { fetchRepo }, 10, t0);
    expect([first.done, first.points]).toEqual([2, 2]);
    const rows1 = await db.select().from(repoStarHistory).orderBy(asc(repoStarHistory.repoKey));
    expect(rows1).toEqual([
      { repoKey: "x/r1", observedAt: t0, stars: 100 },
      { repoKey: "y/r2", observedAt: t0, stars: 100 },
    ]);

    // 같은 시각·1시간 뒤 재수확 — 스냅숏은 갱신되지만 점은 늘지 않는다.
    stars = 110;
    const same = await harvestGithubStats(db, { fetchRepo }, 10, t0);
    const later = await harvestGithubStats(db, { fetchRepo }, 10, new Date(t0.getTime() + H));
    expect([same.done, same.points, later.done, later.points]).toEqual([2, 0, 2, 0]);
    expect(await db.select().from(repoStarHistory)).toHaveLength(2);

    // 하루 뒤 — 레포마다 둘째 점(그 회차의 별 수).
    stars = 130;
    const t1 = new Date(t0.getTime() + 24 * H);
    const next = await harvestGithubStats(db, { fetchRepo }, 10, t1);
    expect(next.points).toBe(2);
    const r1 = await db.select().from(repoStarHistory).where(eq(repoStarHistory.repoKey, "x/r1")).orderBy(asc(repoStarHistory.observedAt));
    expect(r1.map((r) => [r.observedAt.getTime(), r.stars])).toEqual([[t0.getTime(), 100], [t1.getTime(), 130]]);
  });
});
