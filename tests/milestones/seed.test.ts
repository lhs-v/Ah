import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, wikiPages } from "@/db/schema";
import { MILESTONES, seedMilestones } from "@/milestones/seed";

describe("MILESTONES 데이터", () => {
  it("15~20개의 이정표를 담는다", () => {
    expect(MILESTONES.length).toBeGreaterThanOrEqual(15);
    expect(MILESTONES.length).toBeLessThanOrEqual(20);
  });

  it("튜링 1950을 가장 이른 이정표로 포함한다", () => {
    const sorted = [...MILESTONES].sort((a, b) => a.publicationDate.localeCompare(b.publicationDate));
    expect(sorted[0].publicationDate.startsWith("1950")).toBe(true);
    expect(sorted[0].title).toContain("Computing Machinery");
  });

  it("모든 이정표에 제목·연도·한 줄 요약이 있다", () => {
    for (const m of MILESTONES) {
      expect(m.title).toBeTruthy();
      expect(m.publicationDate).toMatch(/^\d{4}/);
      expect(m.summary.length).toBeGreaterThan(5);
    }
  });
});

describe("seedMilestones", () => {
  it("milestone 논문과 위키 페이지를 만든다", async () => {
    const db = await createTestDb();
    await seedMilestones(db);
    const rows = await db.select().from(papers).where(eq(papers.kind, "milestone"));
    expect(rows.length).toBe(MILESTONES.length);
    expect(rows[0].status).toBe("ready");
    const pages = await db.select().from(wikiPages).where(eq(wikiPages.type, "paper"));
    expect(pages.length).toBe(MILESTONES.length);
  });

  it("두 번 실행해도 중복되지 않는다 (idempotent)", async () => {
    const db = await createTestDb();
    await seedMilestones(db);
    await seedMilestones(db);
    const rows = await db.select().from(papers).where(eq(papers.kind, "milestone"));
    expect(rows.length).toBe(MILESTONES.length);
    const pages = await db.select().from(wikiPages).where(eq(wikiPages.type, "paper"));
    expect(pages.length).toBe(MILESTONES.length);
  });
});
