// tests/institutions/trajectory.test.ts
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { myAreas, paperTasks, taskAreaMap, tasks } from "@/db/schema";
import { seedMyAreas } from "@/classify/my-areas";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { institutionTrajectory } from "@/institutions/trajectory";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";

async function areaTask(db: Awaited<ReturnType<typeof createTestDb>>, areaSlug: string, taskSlug: string): Promise<string> {
  const [area] = await db.select().from(myAreas).where(eq(myAreas.slug, areaSlug));
  const [t] = await db.insert(tasks).values({ cwcId: `t-${taskSlug}`, name: taskSlug, slug: taskSlug }).returning();
  await db.insert(taskAreaMap).values({ taskId: t.id, myAreaId: area.id, source: "seed" });
  return t.id;
}

describe("institutionTrajectory — 연도 × 내 Area(영역 없는 편은 misc) (§7)", () => {
  it("primary task → task_area_map → my_areas · 미매핑·무태스크·비primary만 = misc · 연도 asc → area asc(misc 꼬리)", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const lm = await areaTask(db, "lm", "language-modeling");
    const vision = await areaTask(db, "vision", "image-classification");
    const [unmappedTask] = await db.insert(tasks).values({ cwcId: "t-x", name: "x", slug: "x-task" }).returning();
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "Google", g);
    const a = await seedAuthorRow(db, "a");
    const mk = async (title: string, date: string | null) => {
      const p = await seedPaper(db, { title, date });
      await linkAuthor(db, p, a, 0, "Google");
      return p;
    };
    const p1 = await mk("P1", "2023-01-01"); await db.insert(paperTasks).values({ paperId: p1, taskId: lm, isPrimary: true });
    const p2 = await mk("P2", "2023-05-01"); await db.insert(paperTasks).values({ paperId: p2, taskId: lm, isPrimary: true });
    const p3 = await mk("P3", "2023-06-01"); await db.insert(paperTasks).values({ paperId: p3, taskId: vision, isPrimary: true });
    const p4 = await mk("P4", "2024-01-01"); await db.insert(paperTasks).values({ paperId: p4, taskId: unmappedTask.id, isPrimary: true }); // 미매핑 → misc
    const p5 = await mk("P5", "2024-02-01"); await db.insert(paperTasks).values({ paperId: p5, taskId: lm, isPrimary: false });        // 비primary만 → misc
    await mk("P6", "2024-03-01");                                                                                                        // 무태스크 → misc
    await mk("P-nodate", null);                                                                                                          // 연도 없음 → 궤적 제외
    await rebuildPaperInstitutions(db);
    expect(await institutionTrajectory(db, g)).toEqual([
      { year: "2023", area: "lm", count: 2 },
      { year: "2023", area: "vision", count: 1 },
      { year: "2024", area: "misc", count: 3 },
    ]);
  });

  it("흡수된 기관 id로 물으면 흡수처의 궤적(합산) · 링크 없는 기관은 []", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const meta = await seedInstitution(db, "meta");
    const fair = await seedInstitution(db, "fair", { mergedIntoId: meta });
    await seedAlias(db, "FAIR", fair);
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, await seedPaper(db, { title: "P", date: "2022-01-01" }), a, 0, "FAIR");
    await rebuildPaperInstitutions(db);
    expect(await institutionTrajectory(db, fair)).toEqual([{ year: "2022", area: "misc", count: 1 }]);
    expect(await institutionTrajectory(db, meta)).toEqual([{ year: "2022", area: "misc", count: 1 }]);
    expect(await institutionTrajectory(db, await seedInstitution(db, "empty"))).toEqual([]);
  });
});
