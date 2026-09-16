import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { topAuthors } from "@/graph/top-authors";
import { papers, authors, paperAuthors, tasks, paperTasks, myAreas, taskAreaMap } from "@/db/schema";
import { seedMyAreas } from "@/classify/my-areas";

// 헬퍼: 논문을 특정 내 Area(slug)에 primary task로 매핑. (seedMyAreas 후 호출)
async function mapPaperToArea(
  db: Awaited<ReturnType<typeof createTestDb>>,
  paperId: string,
  areaSlug: string,
  taskSlug: string,
) {
  const [area] = await db.select().from(myAreas).where(eq(myAreas.slug, areaSlug));
  let [task] = await db.select().from(tasks).where(eq(tasks.slug, taskSlug));
  if (!task) {
    [task] = await db.insert(tasks).values({ cwcId: `cwc-${taskSlug}`, name: taskSlug, slug: taskSlug }).returning();
    await db.insert(taskAreaMap).values({ taskId: task.id, myAreaId: area.id, source: "seed" });
  }
  await db.insert(paperTasks).values({ paperId, taskId: task.id, isPrimary: true });
}

describe("topAuthors — 코퍼스 논문 수 내림차순(동률은 저자 citationCount), 분야별도 동일 규칙", () => {
  it("전역 목록: 논문 수 많은 저자 우선, 동률은 citationCount 큰 쪽", async () => {
    const db = await createTestDb();

    // 논문 3편: NLP×2, Vision×1 (laneOfFields 실제 매핑 기준)
    const [p1] = await db.insert(papers).values({ title: "NLP Paper 1", fields: ["LLM"], status: "ready" }).returning();
    const [p2] = await db.insert(papers).values({ title: "NLP Paper 2", fields: ["NLP"], status: "ready" }).returning();
    const [p3] = await db.insert(papers).values({ title: "Vision Paper", fields: ["Vision"], status: "ready" }).returning();

    // 저자 A: citationCount=1000, B: citationCount=500
    const [aA] = await db.insert(authors).values({ name: "Author A", slug: "author-a", s2AuthorId: "s2a", citationCount: 1000 }).returning();
    const [aB] = await db.insert(authors).values({ name: "Author B", slug: "author-b", s2AuthorId: "s2b", citationCount: 500 }).returning();

    // A가 p1, p2(NLP×2) + p3(Vision×1) = 3편, B가 p1(NLP×1)만
    await db.insert(paperAuthors).values({ paperId: p1.id, authorId: aA.id, position: 0 });
    await db.insert(paperAuthors).values({ paperId: p2.id, authorId: aA.id, position: 0 });
    await db.insert(paperAuthors).values({ paperId: p3.id, authorId: aA.id, position: 0 });
    await db.insert(paperAuthors).values({ paperId: p1.id, authorId: aB.id, position: 1 });

    const result = await topAuthors(db);

    // global: A(3편) > B(1편)
    expect(result.global[0].authorId).toBe(aA.id);
    expect(result.global[0].papers).toBe(3);
    expect(result.global[1].authorId).toBe(aB.id);
    expect(result.global[1].papers).toBe(1);
  });

  it("동률 정렬: 논문 수 같으면 citationCount 큰 쪽, 그다음 이름 오름차순", async () => {
    const db = await createTestDb();

    const [p1] = await db.insert(papers).values({ title: "P1", fields: ["LLM"], status: "ready" }).returning();
    const [p2] = await db.insert(papers).values({ title: "P2", fields: ["LLM"], status: "ready" }).returning();

    // A와 B 각각 1편씩, A가 citationCount 더 높음
    const [aA] = await db.insert(authors).values({ name: "Author A", slug: "author-a", citationCount: 800 }).returning();
    const [aB] = await db.insert(authors).values({ name: "Author B", slug: "author-b", citationCount: 200 }).returning();

    await db.insert(paperAuthors).values({ paperId: p1.id, authorId: aA.id, position: 0 });
    await db.insert(paperAuthors).values({ paperId: p2.id, authorId: aB.id, position: 0 });

    const result = await topAuthors(db);

    expect(result.global[0].authorId).toBe(aA.id); // citationCount 큰 쪽 우선
    expect(result.global[1].authorId).toBe(aB.id);
  });

  it("byMyArea: 내 Area별 top 목록에 해당 Area 논문 저자만 포함 (E-3 §1.10)", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);

    const [pNlp1] = await db.insert(papers).values({ title: "NLP1", status: "ready" }).returning();
    const [pNlp2] = await db.insert(papers).values({ title: "NLP2", status: "ready" }).returning();
    const [pVis] = await db.insert(papers).values({ title: "Vis1", status: "ready" }).returning();
    // lm Area×2편, vision Area×1편
    await mapPaperToArea(db, pNlp1.id, "lm", "language-modeling");
    await mapPaperToArea(db, pNlp2.id, "lm", "language-modeling");
    await mapPaperToArea(db, pVis.id, "vision", "image-classification");

    const [aA] = await db.insert(authors).values({ name: "Author A", slug: "author-a", s2AuthorId: "s2a", citationCount: 1000 }).returning();
    const [aB] = await db.insert(authors).values({ name: "Author B", slug: "author-b", s2AuthorId: "s2b", citationCount: 500 }).returning();

    // A는 lm×2, B는 lm×1 + vision×1
    await db.insert(paperAuthors).values({ paperId: pNlp1.id, authorId: aA.id, position: 0 });
    await db.insert(paperAuthors).values({ paperId: pNlp2.id, authorId: aA.id, position: 0 });
    await db.insert(paperAuthors).values({ paperId: pNlp1.id, authorId: aB.id, position: 1 });
    await db.insert(paperAuthors).values({ paperId: pVis.id, authorId: aB.id, position: 0 });

    const result = await topAuthors(db);

    // lm Area: A(2편) > B(1편)
    const lmList = result.byMyArea["lm"];
    expect(lmList).toBeDefined();
    expect(lmList[0].authorId).toBe(aA.id);
    expect(lmList[0].papers).toBe(2);
    expect(lmList[1].authorId).toBe(aB.id);
    expect(lmList[1].papers).toBe(1);

    // vision Area: B(1편)
    const visList = result.byMyArea["vision"];
    expect(visList).toBeDefined();
    expect(visList[0].authorId).toBe(aB.id);
    expect(visList[0].papers).toBe(1);

    // areaMeta: 라벨·색·순서 노출
    expect(result.areaMeta["lm"].name).toBe("언어모델");
    expect(result.areaMeta["vision"].hue).toBe("#5ecb8a");
  });

  it("s2AuthorId 없는 저자는 '미정규화' 표기를 위해 s2AuthorId=null로 반환된다", async () => {
    const db = await createTestDb();

    const [p1] = await db.insert(papers).values({ title: "P1", fields: ["LLM"], status: "ready" }).returning();
    const [aNoS2] = await db.insert(authors).values({ name: "Unknown Author", slug: "unknown-author" }).returning();
    await db.insert(paperAuthors).values({ paperId: p1.id, authorId: aNoS2.id, position: 0 });

    const result = await topAuthors(db);

    expect(result.global[0].s2AuthorId).toBeNull();
  });

  it("TopAuthorRow에 hIndex·citationCount가 저자 행 값으로 반환된다", async () => {
    const db = await createTestDb();

    const [p1] = await db.insert(papers).values({ title: "P1", fields: ["LLM"], status: "ready" }).returning();
    const [aA] = await db.insert(authors).values({ name: "H-Index Author", slug: "h-index-author", hIndex: 42, citationCount: 9999 }).returning();
    await db.insert(paperAuthors).values({ paperId: p1.id, authorId: aA.id, position: 0 });

    const result = await topAuthors(db);

    expect(result.global[0].hIndex).toBe(42);
    expect(result.global[0].citationCount).toBe(9999);
  });

  // 저자 사이클 T7: 이름 링크가 /library?q=에서 /authors/[slug]로 바뀌며 행에 slug·정체성 배지 재료가 실린다.
  it("TopAuthorRow에 slug·identityVerdict가 저자 행 값으로 반환된다(미검증은 null)", async () => {
    const db = await createTestDb();
    const [p1] = await db.insert(papers).values({ title: "P1", status: "ready" }).returning();
    const [aA] = await db.insert(authors).values({ name: "Slugged", slug: "slugged", identityVerdict: "corrected" }).returning();
    await db.insert(paperAuthors).values({ paperId: p1.id, authorId: aA.id, position: 0 });
    const result = await topAuthors(db);
    expect(result.global[0].slug).toBe("slugged");
    expect(result.global[0].identityVerdict).toBe("corrected");
  });
});
