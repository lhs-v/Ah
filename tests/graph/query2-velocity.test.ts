import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperRepos, paperCitationHistory, repoStarHistory, repoStats } from "@/db/schema";
import { loadGraph2 } from "@/graph/query2";

// 혜성 2묶음 B — G2Node 속도 둘(주당): 인용 속도(별 혜성) · 공식 레포 스타 속도(위성 꼬리). 이력 두 점(6일 이상) → 차/주, 한 점 → 폴백.
const NOW = new Date("2026-10-23T00:00:00Z");
const DAY = 86_400_000;
const daysAgo = (d: number) => new Date(NOW.getTime() - d * DAY);
const WEEKS_PER_YEAR = 365.25 / 7;

describe("loadGraph2 — citationVelocity·starVelocity", () => {
  it("인용 이력 두 행(14일) → (차 / 주) · 한 행 → 연평균 폴백 · 이력 없으면 지금 citation_count 한 점 · 인용 수 없으면 null", async () => {
    const db = await createTestDb();
    const [two] = await db.insert(papers).values({ title: "Two", publicationDate: "2020-03", citationCount: 140 }).returning();
    const [one] = await db.insert(papers).values({ title: "One", publicationDate: "2021-03", citationCount: 1000 }).returning();
    const [none] = await db.insert(papers).values({ title: "NoHistory", publicationDate: "2024-03", citationCount: 52 }).returning();
    const [unk] = await db.insert(papers).values({ title: "Unknown", publicationDate: "2024-03" }).returning();
    await db.insert(paperCitationHistory).values([
      { paperId: two.id, observedAt: daysAgo(14), citationCount: 100 },
      { paperId: two.id, observedAt: daysAgo(0), citationCount: 140 },
      { paperId: one.id, observedAt: daysAgo(0), citationCount: 1000 },
    ]);
    const g = await loadGraph2(db, { now: NOW });
    const v = (id: string) => g.nodes.find((n) => n.id === id)!.citationVelocity;
    expect(v(two.id)).toBeCloseTo(20, 6);                         // 40 / 2주
    expect(v(one.id)).toBeCloseTo(1000 / 5 / WEEKS_PER_YEAR, 6);  // 2026 − 2021 = 5년
    expect(v(none.id)).toBeCloseTo(52 / 2 / WEEKS_PER_YEAR, 6);   // 이력 없음 — 지금 값 한 점(2년)
    expect(v(unk.id)).toBeNull();
  });

  it("공식 레포 스타 이력 두 행(7일) → 스타/주 · 한 행 → repo_stats.starsPerHour × 168 · 사라진 레포·비공식은 제외 · 여럿이면 최대", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", publicationDate: "2024-01" }).returning();
    const [b] = await db.insert(papers).values({ title: "B", publicationDate: "2024-01" }).returning();
    const [c] = await db.insert(papers).values({ title: "C", publicationDate: "2024-01" }).returning();
    await db.insert(paperRepos).values([
      { paperId: a.id, url: "https://github.com/o/a", owner: "o", name: "a", stars: 1700, isOfficial: true },
      { paperId: a.id, url: "https://github.com/o/a2", owner: "o", name: "a2", stars: 10, isOfficial: true },
      { paperId: a.id, url: "https://github.com/x/fork", owner: "x", name: "fork", stars: 9000, isOfficial: false },
      { paperId: b.id, url: "https://github.com/o/b", owner: "o", name: "b", stars: 300, isOfficial: true },
      { paperId: c.id, url: "https://github.com/o/c", owner: "o", name: "c", stars: 50, isOfficial: true },
    ]);
    await db.insert(repoStarHistory).values([
      { repoKey: "o/a", observedAt: daysAgo(7), stars: 1000 },
      { repoKey: "o/a", observedAt: daysAgo(0), stars: 1700 },
      { repoKey: "o/a2", observedAt: daysAgo(7), stars: 0 },
      { repoKey: "o/a2", observedAt: daysAgo(0), stars: 10 },
      { repoKey: "x/fork", observedAt: daysAgo(7), stars: 0 },
      { repoKey: "x/fork", observedAt: daysAgo(0), stars: 9000 },
      { repoKey: "o/b", observedAt: daysAgo(1), stars: 300 },
      { repoKey: "o/c", observedAt: daysAgo(7), stars: 0 },
      { repoKey: "o/c", observedAt: daysAgo(0), stars: 50 },
    ]);
    await db.insert(repoStats).values([
      { repoKey: "o/b", stars: 300, fetchedAt: daysAgo(1), starsPerHour: 0.5 },
      { repoKey: "o/c", stars: 50, fetchedAt: daysAgo(0), starsPerHour: 2, goneAt: daysAgo(0) },
    ]);
    const g = await loadGraph2(db, { now: NOW });
    const v = (id: string) => g.nodes.find((n) => n.id === id)!.starVelocity;
    expect(v(a.id)).toBeCloseTo(700, 6);  // o/a 700/주 > o/a2 10/주 · 비공식 fork 9000은 보지 않는다
    expect(v(b.id)).toBeCloseTo(0.5 * 168, 6);
    expect(v(c.id)).toBeNull();           // 사라진 레포
  });
});
