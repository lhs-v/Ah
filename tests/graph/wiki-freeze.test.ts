import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, edges, citations, wikiPages, wikiLinks } from "@/db/schema";
import { rebuildEdgesForPaper } from "@/graph/edges";
import { loadGraph2 } from "@/graph/query2";
import { loadLineage } from "@/graph/lineage";
import { upsertEmbedding } from "@/embeddings/store";

// 위키 동결(2026-07-13 사용자 지시) 회귀 방어 — 지도·계보·엣지가 wiki_pages·wiki_links를 읽지 않음을 고정한다.
//
// 왜 이 파일이 필요한가: 동결로 두 테이블은 0행이 됐는데 읽는 코드는 남아 있었다. 빈 테이블을 읽는 경로는
// 예외 없이 "조용히 빈 결과"를 내므로 눈에 띄지 않다가, 그 빈 결과가 dedup·불변식의 근거로 쓰이는 순간
// 실사고가 된다(2026-07-24 buildSystemPackage가 0행 wiki_pages로 개념 dedup을 무력화 → 11개 오제안).
// 그래서 "행이 0이면 산출이 0"이 아니라 "행이 있어도 산출이 그대로"를 못박는다 — 읽는 경로가 되살아나면
// 여기가 먼저 깨진다.
//
// wiki_pages·wiki_links 테이블 자체는 남긴다(백업 storage/backup-wiki-relations-2026-07-13.sql 복원 여지).
// corpus/cleanup·dedupe·delete-paper의 삭제 경로도 그래서 정당하다 — 이 파일이 막는 것은 "읽기"뿐이다.

/** 논문 한 편의 paper 위키 페이지 + 그 페이지가 건 개념 링크를 심는다(동결 전 실물 모양). */
async function seedWikiPage(
  db: Awaited<ReturnType<typeof createTestDb>>,
  paperId: string,
  slug: string,
  concepts: string[],
) {
  await db.insert(wikiPages).values({ slug, type: "paper", title: slug, content: "x", paperId, history: [] });
  if (concepts.length > 0) {
    await db.insert(wikiLinks).values(concepts.map((toSlug) => ({ fromSlug: slug, toSlug })));
  }
}

describe("위키 동결 — 엣지(rebuildEdgesForPaper)", () => {
  it("위키 행이 없으면 semantic 엣지만 나온다 (운영 현행 고정)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await upsertEmbedding(db, a.id, "m", [1, 0, 0]);
    await upsertEmbedding(db, b.id, "m", [0.95, 0.05, 0]);

    await rebuildEdgesForPaper(db, a.id);

    const rows = await db.select().from(edges);
    expect(rows.map((r) => r.type)).toEqual(["semantic"]);
  });

  it("위키 행이 있어도 엣지 산출이 달라지지 않는다 — semantic 1개 그대로", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await upsertEmbedding(db, a.id, "m", [1, 0, 0]);
    await upsertEmbedding(db, b.id, "m", [0.95, 0.05, 0]);
    // 동결 전이라면 공유 개념 transformer로 wiki 공동참조 엣지가 1개 더 생겼을 배치
    await seedWikiPage(db, a.id, "paper-a", ["transformer"]);
    await seedWikiPage(db, b.id, "paper-b", ["transformer"]);

    await rebuildEdgesForPaper(db, a.id);

    const rows = await db.select().from(edges);
    expect(rows.map((r) => r.type)).toEqual(["semantic"]);
  });
});

describe("위키 동결 — 지도(loadGraph2)", () => {
  it("위키 행이 있어도 개념 노드·개념 링크가 승격되지 않는다", async () => {
    const db = await createTestDb();
    const rows = [];
    for (let i = 0; i < 4; i++) {
      const [p] = await db
        .insert(papers)
        .values({ title: `P${i}`, fields: ["LLM"], publicationDate: "2020-01" })
        .returning();
      rows.push(p);
    }
    // 동결 전이라면 transformer가 3편 기준(CONCEPT_MIN_PAPERS)을 넘겨 개념 노드로 승격됐을 배치
    await seedWikiPage(db, rows[0].id, "paper-p0", ["transformer"]);
    await seedWikiPage(db, rows[1].id, "paper-p1", ["transformer"]);
    await seedWikiPage(db, rows[2].id, "paper-p2", ["transformer"]);
    await seedWikiPage(db, rows[3].id, "paper-p3", ["transformer"]);

    const g = await loadGraph2(db);

    // "concept" kind·링크 타입은 감사 B4(A13)에서 계약째 지웠다 — 런타임 값으로도 나오지 않는지 문자열로 본다.
    expect(g.nodes.map((n) => n.kind as string)).not.toContain("concept");
    expect(g.links.map((l) => l.type as string)).not.toContain("concept");
    expect(g.nodes.map((n) => n.id).sort()).toEqual(rows.map((p) => p.id).sort());
  });

  it("위키 행이 지도의 논문 노드·cites 링크에는 영향을 주지 않는다", async () => {
    const db = await createTestDb();
    const [old] = await db
      .insert(papers)
      .values({ title: "Old", publicationDate: "2017-06", fields: ["LLM"] })
      .returning();
    const [neu] = await db
      .insert(papers)
      .values({ title: "New", publicationDate: "2020-05", fields: ["LLM"] })
      .returning();
    await db.insert(citations).values({
      citingId: neu.id, citedId: old.id, tier: "load", grade: 3, origin: "local", status: "auto", signals: {},
    });
    const before = await loadGraph2(db);

    await seedWikiPage(db, old.id, "paper-old", ["transformer"]);
    await seedWikiPage(db, neu.id, "paper-new", ["transformer"]);
    const after = await loadGraph2(db);

    expect(after).toEqual(before);
  });
});

describe("위키 동결 — 계보(loadLineage)", () => {
  it("위키 행이 있어도 계보 응답이 달라지지 않고 위키 slug를 싣지 않는다", async () => {
    const db = await createTestDb();
    const A = "11111111-1111-1111-1111-111111111111";
    const B = "22222222-2222-2222-2222-222222222222";
    await db.insert(papers).values([
      { id: A, title: "Self", publicationDate: "2015-06", status: "ready" },
      { id: B, title: "Ancestor", publicationDate: "2013-06", status: "ready" },
    ]);
    await db.insert(citations).values({
      citingId: A, citedId: B, tier: "load", grade: 3, origin: "local", status: "auto", signals: {},
    });
    const before = (await loadLineage(db, A))!;

    await seedWikiPage(db, A, "paper-self", []);
    const after = (await loadLineage(db, A))!;

    expect(after).toEqual(before);
    expect("wikiSlug" in after).toBe(false);
    expect(after.ancestors.map((x) => x.id)).toEqual([B]);
  });
});
