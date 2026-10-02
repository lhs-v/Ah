import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { topAuthors } from "@/graph/top-authors";
import { authorList } from "@/classify/lens-queries";
import { loadPaperAnchors } from "@/anchors/load";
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

  // 감사 잔여: /authors 레일 필터(?anchor=)를 Top 10도 따른다 — 목록과 **같은 술어**(주 앵커 = anchorDistFields.dominantKey).
  it("dominantAnchor — 주 앵커가 그것인 저자만(편수는 전체 편수) · 잔여 키 · 모르는 키는 0명 · 목록의 필터 결과와 모집단이 같다", async () => {
    const db = await createTestDb();
    const mk = async (title: string) => (await db.insert(papers).values({ title, status: "ready" }).returning())[0];
    const n1 = await mk("N1"); const n2 = await mk("N2"); const n3 = await mk("N3"); const v1 = await mk("V1"); const v2 = await mk("V2"); const o1 = await mk("O1");
    for (const p of [n1, n2, n3]) await seedPaperVector(db, p.id, axis(0, 3));
    for (const p of [v1, v2]) await seedPaperVector(db, p.id, axis(1, 3));
    await seedPaperVector(db, o1.id, axis(2, 3));
    const lm = await seedTaskAnchor(db, { slug: "lm", name: "LM", paperIds: [n1.id, n2.id, n3.id] });
    const vis = await seedTaskAnchor(db, { slug: "vis", name: "Vis", paperIds: [v1.id, v2.id] });
    const mkA = async (slug: string, cc: number | null = null) => (await db.insert(authors).values({ name: slug.toUpperCase(), slug, citationCount: cc }).returning())[0];
    const a = await mkA("a"); // N1·N2·V1 → 주 앵커 LM(2:1), 전체 3편
    const b = await mkA("b"); // V1·V2·N3 → 주 앵커 Vis
    const c = await mkA("c"); // N3 1편 → LM(3편 문턱 밖 — 목록엔 없지만 Top 10 모집단엔 든다)
    const d = await mkA("d"); // O1 → 잔여
    await db.insert(paperAuthors).values([
      { paperId: n1.id, authorId: a.id, position: 0 }, { paperId: n2.id, authorId: a.id, position: 0 }, { paperId: v1.id, authorId: a.id, position: 1 },
      { paperId: v1.id, authorId: b.id, position: 0 }, { paperId: v2.id, authorId: b.id, position: 0 }, { paperId: n3.id, authorId: b.id, position: 1 },
      { paperId: n3.id, authorId: c.id, position: 0 },
      { paperId: o1.id, authorId: d.id, position: 0 },
    ]);
    const view = await loadPaperAnchors(db);
    const lmTop = (await topAuthors(db, 10, view, { dominantAnchor: lm.anchorId })).global;
    expect(lmTop.map((x) => [x.slug, x.papers])).toEqual([["a", 3], ["c", 1]]); // 편수 = 전체 편수(앵커 안 편수 아님)
    expect((await topAuthors(db, 10, view, { dominantAnchor: vis.anchorId })).global.map((x) => x.slug)).toEqual(["b"]);
    expect((await topAuthors(db, 10, view, { dominantAnchor: RESIDUAL_ANCHOR.key })).global.map((x) => x.slug)).toEqual(["d"]);
    expect((await topAuthors(db, 10, view, { dominantAnchor: "gone" })).global).toEqual([]);
    expect((await topAuthors(db, 10, view, { dominantAnchor: null })).global).toHaveLength(4); // 필터 없음 = 전역
    // 목록(3편+)에 남은 저자는 전부 같은 필터의 Top 10 모집단에 있다
    for (const key of [lm.anchorId, vis.anchorId, RESIDUAL_ANCHOR.key]) {
      const listed = (await authorList(db, view)).filter((r) => r.dominantKey === key).map((r) => r.slug);
      const top = (await topAuthors(db, 10, view, { dominantAnchor: key })).global.map((x) => x.slug);
      for (const slug of listed) expect(top).toContain(slug);
    }
  });
});
