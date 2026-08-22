import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs, wikiPages, wikiLinks, paperReception, activityLog } from "@/db/schema";

describe("plan 3 schema", () => {
  it("wiki_pages는 slug 유니크, history 기본 []", async () => {
    const db = await createTestDb();
    const [page] = await db
      .insert(wikiPages)
      .values({ slug: "transformer", type: "concept", title: "Transformer", content: "본문" })
      .returning();
    expect(page.history).toEqual([]);
    await expect(
      db.insert(wikiPages).values({ slug: "transformer", type: "concept", title: "중복", content: "x" }),
    ).rejects.toThrow();
  });

  it("wiki_links는 (from,to) 복합 PK", async () => {
    const db = await createTestDb();
    await db.insert(wikiLinks).values({ fromSlug: "a", toSlug: "b" });
    await expect(db.insert(wikiLinks).values({ fromSlug: "a", toSlug: "b" })).rejects.toThrow();
  });

  it("paper_reception은 paper cascade", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    await db.insert(paperReception).values({ paperId: paper.id, source: "s2_context", text: "인용 문장" });
    await db.delete(papers).where(eq(papers.id, paper.id));
    expect(await db.select().from(paperReception)).toHaveLength(0);
  });

  it("ingest_jobs가 reception/wiki 스텝과 run_after 기본값을 가진다", async () => {
    // 'wiki'는 S-Task B2(08-22)로 스텝 실행부(queue.ts 레지스트리·사슬)에서 제거됐지만 enum에는
    // 남는다(과거 원장 행 존치 — schema.ts 주석). 이 케이스는 그 enum 잔존을 스키마 수준에서 핀한다.
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    const [job] = await db.insert(ingestJobs).values({ paperId: paper.id, step: "reception" }).returning();
    expect(job.runAfter).toBeInstanceOf(Date);
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "wiki" });
    expect(await db.select().from(ingestJobs)).toHaveLength(2);
  });

  it("activity_log에 기록된다", async () => {
    const db = await createTestDb();
    const [row] = await db.insert(activityLog).values({ action: "wiki_update", detail: "논문 페이지 생성" }).returning();
    expect(row.paperId).toBeNull();
  });
});
