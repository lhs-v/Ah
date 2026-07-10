import { describe, it, expect } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, wikiPages, wikiLinks, edges, ingestJobs, activityLog } from "@/db/schema";
import { cleanupLegacyMilestones } from "@/corpus/cleanup";

describe("cleanupLegacyMilestones", () => {
  it("PDF 없는 구 이정표를 위키·링크·로그와 함께 삭제한다", async () => {
    const db = await createTestDb();
    // kind='milestone' 레거시 행 삽입 — enum에서 폐기됐으나 cleanup 로직 테스트용으로 raw SQL 사용
    const [dummy] = await db
      .insert(papers)
      .values({ kind: "uploaded", title: "Turing 1950", status: "ready" })
      .returning();
    await db.execute(sql`update papers set kind = 'milestone' where id = ${dummy.id}`);
    const [other] = await db.insert(papers).values({ title: "Other" }).returning();
    await db.insert(wikiPages).values({
      slug: "paper-turing-1950",
      type: "paper",
      title: "Turing 1950",
      content: "스텁",
      paperId: dummy.id,
      history: [],
    });
    await db.insert(wikiLinks).values({ fromSlug: "concept-x", toSlug: "paper-turing-1950" });
    await db.insert(wikiLinks).values({ fromSlug: "paper-turing-1950", toSlug: "concept-y" });
    await db.insert(edges).values(
      dummy.id <= other.id
        ? { srcId: dummy.id, dstId: other.id, type: "semantic", weight: 70 }
        : { srcId: other.id, dstId: dummy.id, type: "semantic", weight: 70 },
    );
    await db.insert(ingestJobs).values({ paperId: dummy.id, step: "wiki", status: "done" });
    await db.insert(activityLog).values({ action: "wiki_update", detail: "스텁 생성", paperId: dummy.id });

    await cleanupLegacyMilestones(db);

    expect(await db.select().from(papers).where(eq(papers.id, dummy.id))).toHaveLength(0);
    expect(await db.select().from(wikiPages)).toHaveLength(0);
    expect(await db.select().from(wikiLinks)).toHaveLength(0);
    expect(await db.select().from(edges)).toHaveLength(0); // FK cascade
    expect(await db.select().from(ingestJobs)).toHaveLength(0); // FK cascade
    expect(await db.select().from(activityLog)).toHaveLength(0);
    // 무관한 논문은 생존
    expect(await db.select().from(papers).where(eq(papers.id, other.id))).toHaveLength(1);
  });

  it("실물화된(pdfPath 있는) 구 이정표는 삭제하지 않고 external로 강등한다", async () => {
    const db = await createTestDb();
    // kind='milestone' 레거시 행 삽입 — enum에서 폐기됐으나 cleanup 로직 테스트용으로 raw SQL 사용
    const [hydrated] = await db
      .insert(papers)
      .values({ kind: "uploaded", title: "Transformer", pdfPath: "/tmp/t.pdf", status: "ready" })
      .returning();
    await db.execute(sql`update papers set kind = 'milestone' where id = ${hydrated.id}`);
    await db.insert(wikiPages).values({
      slug: "paper-transformer",
      type: "paper",
      title: "Transformer",
      content: "실물 위키",
      paperId: hydrated.id,
      history: [],
    });
    await cleanupLegacyMilestones(db);
    const [after] = await db.select().from(papers).where(eq(papers.id, hydrated.id));
    expect(after.kind).toBe("external");
    expect(after.pdfPath).toBe("/tmp/t.pdf"); // 본문·상태 무손상
    expect(after.status).toBe("ready");
    expect(await db.select().from(wikiPages)).toHaveLength(1); // 강등 논문의 위키는 생존
  });

  it("대상이 없으면 no-op이다 (idempotent — 부팅마다 실행 가능)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ kind: "uploaded", title: "Normal" });
    await cleanupLegacyMilestones(db);
    await cleanupLegacyMilestones(db);
    const rows = await db.select().from(papers);
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe("uploaded");
  });
});
