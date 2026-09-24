import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { topAuthors } from "@/graph/top-authors";
import { papers, authors, paperAuthors } from "@/db/schema";
import { RESIDUAL_ANCHOR, hueForPosition } from "@/anchors/palette";
import { ANCHOR_MAX } from "@/anchors/vocab";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";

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
    expect(result.byAnchor).toEqual({}); // 앵커 0 → 잔여 절 = 전역과 같은 목록이라 싣지 않는다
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

  it("byAnchor: 앵커별 top은 그 앵커 소속 논문 저자만 · 키 = anchorId · 잔여는 'residual' 절(앵커 ≥1일 때) · anchorMeta는 앵커 순서", async () => {
    const db = await createTestDb();
    const mk = async (title: string) => (await db.insert(papers).values({ title, status: "ready" }).returning())[0];
    const pNlp1 = await mk("NLP1"); const pNlp2 = await mk("NLP2"); const pVis = await mk("Vis1"); const pOther = await mk("Other");
    // 축 단위 벡터 — 같은 축 = 그 앵커 1.0, 다른 축 = 음수(평균 제거 코사인). pOther는 어느 앵커와도 문턱 미달 → 잔여.
    for (const p of [pNlp1, pNlp2]) await seedPaperVector(db, p.id, axis(0, 3));
    await seedPaperVector(db, pVis.id, axis(1, 3));
    await seedPaperVector(db, pOther.id, axis(2, 3));
    const lm = await seedTaskAnchor(db, { slug: "language-modeling", name: "Language Modeling", paperIds: [pNlp1.id, pNlp2.id] });
    const vis = await seedTaskAnchor(db, { slug: "image-classification", name: "Image Classification", paperIds: [pVis.id] });
    const [aA] = await db.insert(authors).values({ name: "Author A", slug: "author-a", s2AuthorId: "s2a", citationCount: 1000 }).returning();
    const [aB] = await db.insert(authors).values({ name: "Author B", slug: "author-b", s2AuthorId: "s2b", citationCount: 500 }).returning();
    const [aC] = await db.insert(authors).values({ name: "Author C", slug: "author-c" }).returning();
    await db.insert(paperAuthors).values([
      { paperId: pNlp1.id, authorId: aA.id, position: 0 }, { paperId: pNlp2.id, authorId: aA.id, position: 0 },
      { paperId: pNlp1.id, authorId: aB.id, position: 1 }, { paperId: pVis.id, authorId: aB.id, position: 0 },
      { paperId: pOther.id, authorId: aC.id, position: 0 },
    ]);
    const r = await topAuthors(db);
    expect(r.byAnchor[lm.anchorId].map((x) => [x.authorId, x.papers])).toEqual([[aA.id, 2], [aB.id, 1]]);
    expect(r.byAnchor[vis.anchorId].map((x) => x.authorId)).toEqual([aB.id]);
    expect(r.byAnchor[RESIDUAL_ANCHOR.key].map((x) => x.authorId)).toEqual([aC.id]);
    expect(r.anchorMeta[lm.anchorId]).toEqual({ name: "Language Modeling", hue: hueForPosition(0), position: 0 });
    expect(r.anchorMeta[vis.anchorId].hue).toBe(hueForPosition(1));
    expect(r.anchorMeta[RESIDUAL_ANCHOR.key]).toEqual({ name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue, position: ANCHOR_MAX });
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
