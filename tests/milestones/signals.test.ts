import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, edges, paperReception } from "@/db/schema";
import { collectSignals } from "@/milestones/signals";

describe("collectSignals", () => {
  it("빈 DB에서는 빈 배열을 반환한다", async () => {
    const db = await createTestDb();
    expect(await collectSignals(db)).toEqual([]);
  });

  it("논문별 degree·reception·코퍼스 메타·isMilestone을 모은다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", publicationDate: "2020-05", corpusAxis: "award", corpusReason: "best paper", org: "Google", isMilestone: true }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await db.insert(edges).values(a.id <= b.id ? { srcId: a.id, dstId: b.id, type: "semantic", weight: 70 } : { srcId: b.id, dstId: a.id, type: "semantic", weight: 70 });
    await db.insert(paperReception).values({ paperId: a.id, source: "s2_context", text: "cited" });
    const sigs = await collectSignals(db);
    const sa = sigs.find((s) => s.id === a.id)!;
    const sb = sigs.find((s) => s.id === b.id)!;
    expect(sa).toMatchObject({ title: "A", year: "2020", degree: 1, reception: 1, isMilestone: true, corpusAxis: "award", org: "Google", lane: "기타" });
    expect(sb).toMatchObject({ degree: 1, reception: 0, isMilestone: false, corpusAxis: null, lane: "기타" });
  });
});
