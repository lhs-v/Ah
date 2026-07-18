import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";

describe("0005 코퍼스·이정표 스키마", () => {
  it("papers에 isMilestone·fields·corpusAxis·corpusReason·org가 있고 기본값이 맞다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    expect(p.isMilestone).toBe(false);
    expect(p.fields).toEqual([]);
    expect(p.corpusAxis).toBeNull();
    expect(p.corpusReason).toBeNull();
    expect(p.org).toBeNull();
  });

  it("papers에 코퍼스 메타를 저장한다", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({
        title: "T",
        fields: ["LLM", "Alignment"],
        corpusAxis: "direction",
        corpusReason: "OpenAI 방향성",
        org: "OpenAI",
        isMilestone: true,
      })
      .returning();
    expect(p.fields).toEqual(["LLM", "Alignment"]);
    expect(p.corpusAxis).toBe("direction");
    expect(p.isMilestone).toBe(true);
  });
});
