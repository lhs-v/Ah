import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { loadTimeline } from "@/graph/timeline";

describe("loadTimeline", () => {
  it("출판일 오름차순으로 논문을 반환한다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "Newer", publicationDate: "2020-05", kind: "uploaded" });
    await db.insert(papers).values({ title: "Older", publicationDate: "1950", isMilestone: true });
    const items = await loadTimeline(db);
    expect(items.map((i) => i.title)).toEqual(["Older", "Newer"]);
    expect(items[0].year).toBe(1950);
    expect(items[0].isMilestone).toBe(true);
  });

  it("출판일이 없는 논문은 제외한다 (타임라인에 배치 불가)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "No date" });
    await db.insert(papers).values({ title: "Dated", publicationDate: "2017-06" });
    const items = await loadTimeline(db);
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe("Dated");
  });

  it("연도만 있는 값과 YYYY-MM 값을 모두 파싱한다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "YearOnly", publicationDate: "1986" });
    await db.insert(papers).values({ title: "YearMonth", publicationDate: "2012-09-30" });
    const items = await loadTimeline(db);
    expect(items.find((i) => i.title === "YearOnly")?.year).toBe(1986);
    expect(items.find((i) => i.title === "YearMonth")?.year).toBe(2012);
  });
});
