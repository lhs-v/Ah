import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperRepos, paperCitationHistory, repoStarHistory, repoStats } from "@/db/schema";
import { loadGraph2 } from "@/graph/query2";

// 혜성 2묶음 B — G2Node 속도 둘(주당): 인용 속도(별 혜성) · 공식 레포 스타 속도(위성 꼬리).
//   실측만: 이력 두 점 이상 · 6일 이상 · 최근 28일 창(가장 늦은 관측에서) → 차/주, 아니면 null(연평균·스타/시간 폴백 없음).
const NOW = new Date("2026-10-23T00:00:00Z");
const DAY = 86_400_000;
const daysAgo = (d: number) => new Date(NOW.getTime() - d * DAY);

describe("loadGraph2 — citationVelocity·starVelocity(실측만)", () => {
  it("인용: 두 행 14일 → 차/주 · 두 행 7일 → 값 · 두 행 5일 → null · 한 행 → null · 이력 없음 → null(지금 값이 있어도) · 40일 전 점은 창 밖", async () => {
    const db = await createTestDb();
    const mk = async (title: string, citationCount: number) =>
      (await db.insert(papers).values({ title, publicationDate: "2021-03", citationCount }).returning())[0];
    const two = await mk("Two14", 140), seven = await mk("Two7", 150), five = await mk("Two5", 150);
    const one = await mk("One", 1000), none = await mk("NoHistory", 52), old = await mk("OldPoint", 100);
    await db.insert(paperCitationHistory).values([
      { paperId: two.id, observedAt: daysAgo(14), citationCount: 100 },
      { paperId: two.id, observedAt: daysAgo(0), citationCount: 140 },
      { paperId: seven.id, observedAt: daysAgo(7), citationCount: 100 },
      { paperId: seven.id, observedAt: daysAgo(0), citationCount: 150 },
      { paperId: five.id, observedAt: daysAgo(5), citationCount: 100 },
      { paperId: five.id, observedAt: daysAgo(0), citationCount: 150 },
      { paperId: one.id, observedAt: daysAgo(0), citationCount: 1000 },
      { paperId: old.id, observedAt: daysAgo(40), citationCount: 0 },
      { paperId: old.id, observedAt: daysAgo(0), citationCount: 100 },
    ]);
    const g = await loadGraph2(db);
    const v = (id: string) => g.nodes.find((n) => n.id === id)!.citationVelocity;
    expect(v(two.id)).toBeCloseTo(20, 6);   // 40 / 2주
    expect(v(seven.id)).toBeCloseTo(50, 6); // 50 / 1주
    expect(v(five.id)).toBeNull();
    expect(v(one.id)).toBeNull();
    expect(v(none.id)).toBeNull();
    expect(v(old.id)).toBeNull();           // 창(28일) 안에 짝이 없다
  });

  it("스타: 공식 레포 두 행 7일 → 스타/주 · 한 행 → null(starsPerHour 폴백 없음) · 사라진 레포·비공식 제외 · 여럿이면 최대", async () => {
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
      { repoKey: "o/a", observedAt: daysAgo(40), stars: 0 }, // 창 밖 — 무시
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
    const g = await loadGraph2(db);
    const v = (id: string) => g.nodes.find((n) => n.id === id)!.starVelocity;
    expect(v(a.id)).toBeCloseTo(700, 6);  // o/a 700/주 > o/a2 10/주 · 비공식 fork 9000은 보지 않는다
    expect(v(b.id)).toBeNull();           // 한 점뿐 — starsPerHour가 있어도 폴백 없음
    expect(v(c.id)).toBeNull();           // 사라진 레포
  });

  // 혜성 기준(지도 UX 스펙 §11) — 같은 이력에서 citationJump(citation-velocity citationJumpOf)를 싣는다.
  it("citationJump: 창 안 보정 점프 → true · 꾸준히 늘었거나 한 번 늘었으면 → false · 점프가 창 밖 → false · 이력 없음 → false", async () => {
    const db = await createTestDb();
    const mk = async (title: string) => (await db.insert(papers).values({ title, publicationDate: "2024-01", citationCount: 100 }).returning())[0];
    const steady = await mk("Steady"), once = await mk("Once"), jump = await mk("Jump"), old = await mk("OldJump"), none = await mk("None");
    const pts = (paperId: string, vals: [number, number][]) => vals.map(([d, citationCount]) => ({ paperId, observedAt: daysAgo(d), citationCount }));
    await db.insert(paperCitationHistory).values([
      ...pts(steady.id, [[12, 100], [6, 104], [0, 109]]),
      ...pts(once.id, [[12, 100], [6, 100], [0, 130]]),
      ...pts(jump.id, [[18, 0], [12, 928], [6, 1155], [0, 1490]]),
      ...pts(old.id, [[40, 0], [35, 928], [12, 1155], [0, 1490]]),
    ]);
    const g = await loadGraph2(db);
    const j = (id: string) => g.nodes.find((n) => n.id === id)!.citationJump;
    expect(j(steady.id)).toBe(false);
    expect(j(once.id)).toBe(false);
    expect(j(jump.id)).toBe(true);
    expect(j(old.id)).toBe(false);
    expect(j(none.id)).toBe(false);
    expect(g.nodes.find((n) => n.id === jump.id)!.citationVelocity).toBeCloseTo(1490 / (18 / 7), 6); // 속도(카드 "인용 +n/주")는 그대로
  });
});
