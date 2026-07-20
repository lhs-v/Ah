import { describe, it, expect } from "vitest";
import { directCitationNeighbors } from "@/graph/lineage";
import { createTestDb } from "../helpers/db";
import { loadLineage } from "@/graph/lineage";
import { papers, edges, paperReferences, edgeInsights, wikiPages, citations } from "@/db/schema";
import { eq } from "drizzle-orm";
import { orderedPair } from "@/graph/edges";

type Row = { srcId: string; dstId: string; type: string };
// A(2015) → 인용 → B(2013): A가 후손, B가 조상. edges는 정렬되어 저장(src<=dst).
const tOf = new Map([["A", 2015], ["B", 2013], ["C", 2018]]);

describe("directCitationNeighbors — 방향 도출", () => {
  it("나(A)보다 과거(B)는 조상, 미래(C)는 후손으로 가른다", () => {
    // A는 B를 인용, C는 A를 인용. edges 정렬: (A,B)? A>B이므로 (B,A); (A,C) A<C.
    const edgeRows: Row[] = [
      { srcId: "B", dstId: "A", type: "citation" },
      { srcId: "A", dstId: "C", type: "citation" },
    ];
    const { ancestors, descendants } = directCitationNeighbors("A", edgeRows, tOf);
    expect(ancestors).toEqual(["B"]);
    expect(descendants).toEqual(["C"]);
  });

  it("citation이 아닌 엣지는 무시한다", () => {
    const edgeRows: Row[] = [{ srcId: "B", dstId: "A", type: "semantic" }];
    const { ancestors, descendants } = directCitationNeighbors("A", edgeRows, tOf);
    expect(ancestors).toEqual([]);
    expect(descendants).toEqual([]);
  });

  it("동시점(t 동일)·무날짜(null) 이웃은 방향 미상이라 양쪽 어디에도 넣지 않는다", () => {
    const tMap = new Map([["A", 2015], ["D", 2015], ["E", null as number | null]]);
    const edgeRows: Row[] = [
      { srcId: "A", dstId: "D", type: "citation" },
      { srcId: "A", dstId: "E", type: "citation" },
    ];
    const { ancestors, descendants } = directCitationNeighbors("A", edgeRows, tMap);
    expect(ancestors).toEqual([]);
    expect(descendants).toEqual([]);
  });

  it("기준 노드(selfId)의 t가 없으면 빈 결과를 반환한다", () => {
    const tMap = new Map<string, number | null>([["B", 2013]]); // A 없음
    const edgeRows: Row[] = [{ srcId: "B", dstId: "A", type: "citation" }];
    const { ancestors, descendants } = directCitationNeighbors("A", edgeRows, tMap);
    expect(ancestors).toEqual([]);
    expect(descendants).toEqual([]);
  });
});

async function seedPaper(db: any, id: string, title: string, date: string) {
  await db.insert(papers).values({ id, title, publicationDate: date, status: "ready" });
}

describe("loadLineage — 조립", () => {
  it("조상/후손을 방향과 함께, intent와 캐시 insight를 붙여 반환한다", async () => {
    const db = await createTestDb();
    const A = "11111111-1111-1111-1111-111111111111";
    const B = "22222222-2222-2222-2222-222222222222";
    const C = "33333333-3333-3333-3333-333333333333";
    await seedPaper(db, A, "Self", "2015-06");
    await seedPaper(db, B, "Ancestor", "2013-06");
    await seedPaper(db, C, "Descendant", "2018-06");
    // 07-18 단일 원천화: 직계 이웃의 원천은 citations — A(2015)가 B(2013)를 인용, C(2018)가 A를 인용
    await db.insert(citations).values([
      { citingId: A, citedId: B, tier: "load", grade: 3, origin: "local", status: "auto", signals: {} },
      { citingId: C, citedId: A, tier: "nominal", grade: 0, origin: "local", status: "auto", signals: {} },
    ]);
    // intent 원천: A가 B를 methodology로 인용 (paper_references: paperId=A cited=B)
    await db.insert(paperReferences).values({ paperId: A, citedS2Id: "s2B", intent: "methodology" });
    await db.update(papers).set({ s2Id: "s2B" }).where(eq(papers.id, B));
    // 캐시된 insight: A→B
    await db.insert(edgeInsights).values({ citingId: A, citedId: B, insight: "어텐션 차용", model: "test" });
    // 후손 intent: A에 s2Id를 부여하고, C(후손)가 A를 background로 인용
    await db.update(papers).set({ s2Id: "s2A" }).where(eq(papers.id, A));
    await db.insert(paperReferences).values({ paperId: C, citedS2Id: "s2A", intent: "background" });

    const res = (await loadLineage(db, A))!; // 존재하는 논문 — non-null 보장
    expect(res.ancestors).toHaveLength(1);
    expect(res.ancestors[0]).toMatchObject({ id: B, title: "Ancestor", insight: "어텐션 차용" });
    expect(res.ancestors[0].intent).toBe("methodology");
    expect(res.descendants).toHaveLength(1);
    expect(res.descendants[0]).toMatchObject({ id: C, title: "Descendant", insight: null });
    expect(res.descendants[0].intent).toBe("background");
  });

  it("wiki 페이지가 있으면 wikiSlug를 반환한다", async () => {
    const db = await createTestDb();
    const A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    await db.insert(papers).values({ id: A, title: "Self", publicationDate: "2020-01", status: "ready" });
    await db.insert(wikiPages).values({
      slug: "paper-self",
      type: "paper",
      title: "Self",
      content: "# Self\n본문",
      paperId: A,
    });

    const res = (await loadLineage(db, A))!; // 존재하는 논문 — non-null 보장
    expect(res.wikiSlug).toBe("paper-self");
  });

  it("wiki 페이지가 없는 논문이면 wikiSlug가 null이다", async () => {
    const db = await createTestDb();
    const A = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    await db.insert(papers).values({ id: A, title: "No Wiki", publicationDate: "2020-01", status: "ready" });

    const res = (await loadLineage(db, A))!; // 존재하는 논문 — non-null 보장
    expect(res.wikiSlug).toBeNull();
  });

  it("계보 항목에 인용 신호(tier·grade·influential·멘션 요약)가 실린다 (§3.3 뱃지)", async () => {
    const db = await createTestDb();
    const A = "cccccccc-cccc-cccc-cccc-cccccccccccc";
    const B = "dddddddd-dddd-dddd-dddd-dddddddddddd";
    await seedPaper(db, A, "Self", "2015-06");
    await seedPaper(db, B, "Ancestor", "2013-06");
    await db.insert(edges).values({ srcId: orderedPair(A, B)[0], dstId: orderedPair(A, B)[1], type: "citation", weight: 2 });
    await db.insert(citations).values({
      citingId: A, citedId: B, tier: "load", grade: 2, origin: "local", status: "auto",
      signals: { influential: true, mentionCount: 4, sections: ["method"] },
    });
    const res = (await loadLineage(db, A))!; // 존재하는 논문 — non-null 보장
    expect(res.ancestors[0]).toMatchObject({ tier: "load", grade: 2, influential: true, mentionCount: 4 });
  });

  it("methodology 신호는 signals.intents 배열 기준(단일 intent 아님 — 카드 체크리스트 원천)", async () => {
    const db = await createTestDb();
    const A = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
    const B = "ffffffff-ffff-ffff-ffff-ffffffffffff";
    await seedPaper(db, A, "Self", "2015-06");
    await seedPaper(db, B, "Ancestor", "2013-06");
    await db.insert(edges).values({ srcId: orderedPair(A, B)[0], dstId: orderedPair(A, B)[1], type: "citation", weight: 2 });
    // intents에 methodology 포함(대사 신호 ②와 동일 술어 — tier.ts decideTier와 정합)
    await db.insert(citations).values({
      citingId: A, citedId: B, tier: "load", grade: 1, origin: "s2", status: "auto",
      signals: { influential: false, intents: ["background", "methodology"], mentionCount: 0, sections: [] },
    });
    const res = (await loadLineage(db, A))!; // 존재하는 논문 — non-null 보장
    expect(res.ancestors[0].methodology).toBe(true);
    expect(res.ancestors[0].influential).toBe(false);
  });

  it("존재하지 않는 논문 id면 null(라우트가 404로 — 다른 papers API와 일관)", async () => {
    const db = await createTestDb();
    const res = await loadLineage(db, "00000000-0000-0000-0000-000000000000");
    expect(res).toBeNull();
  });
});
