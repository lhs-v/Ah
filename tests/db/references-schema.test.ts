import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperReferences } from "@/db/schema";

describe("0006 paper_references 스키마", () => {
  it("참고문헌 행을 저장하고 논문 삭제 시 cascade된다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    await db.insert(paperReferences).values({
      paperId: p.id,
      citedS2Id: "abc123",
      citedArxivId: "1706.03762",
      intents: ["methodology"], // W1-E24: 단수 intent 컬럼 제거
    });
    const rows = await db.select().from(paperReferences);
    expect(rows).toHaveLength(1);
    expect(rows[0].citedArxivId).toBe("1706.03762");
    const { eq } = await import("drizzle-orm");
    await db.delete(papers).where(eq(papers.id, p.id));
    expect(await db.select().from(paperReferences)).toHaveLength(0);
  });

  it("citedS2Id·citedArxivId는 null 허용, intents는 기본 [] (S2 응답 결손 대응)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    await db.insert(paperReferences).values({ paperId: p.id });
    const [row] = await db.select().from(paperReferences);
    expect(row.citedS2Id).toBeNull();
    expect(row.citedArxivId).toBeNull();
    expect(row.intents).toEqual([]);
  });
});
