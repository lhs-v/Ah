import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, citations, citationMentions, paperReferences, paperReception } from "@/db/schema";
import { loadRelations } from "@/citations/relations-view";

describe("loadRelations — 유래·파급 Top5+문맥 (E-3 §3)", () => {
  it("유래=citingId 방향, grade 내림 Top5, 문맥은 citation_mentions 첫 문장", async () => {
    const db = await createTestDb();
    const [me] = await db.insert(papers).values({ title: "Me", s2Id: "ME", publicationDate: "2020-06" }).returning();
    // 6개의 조상(유래) — Top5로 잘려야 함
    const anc = [];
    for (let i = 0; i < 6; i++) {
      const [p] = await db.insert(papers).values({ title: `Anc${i}`, s2Id: `A${i}`, publicationDate: `201${i}-01` }).returning();
      anc.push(p);
      await db.insert(citations).values({
        citingId: me.id, citedId: p.id, tier: "load", grade: i, origin: "local", status: "auto",
        signals: { mentionCount: 1, influential: i === 5, sections: ["method"] },
      });
    }
    // 최고 grade(5) 조상에 mention 문장
    await db.insert(citationMentions).values({
      citingId: me.id, citedId: anc[5].id, ord: 0, sentence: "We build directly on Anc5's method.", section: "method",
    });
    const rel = await loadRelations(db, me.id);
    expect(rel.origins).toHaveLength(5); // Top5
    // grade 내림 → 첫 행은 grade 5(anc[5])
    expect(rel.origins[0].paperId).toBe(anc[5].id);
    expect(rel.origins[0].grade).toBe(5);
    expect(rel.origins[0].influential).toBe(true);
    expect(rel.origins[0].context).toBe("We build directly on Anc5's method.");
    // grade 0 조상은 Top5 밖으로 탈락
    expect(rel.origins.map((r) => r.paperId)).not.toContain(anc[0].id);
  });

  it("파급=citedId 방향, 문맥은 후손 본문의 mention(citing=후손, cited=나)", async () => {
    const db = await createTestDb();
    const [me] = await db.insert(papers).values({ title: "Me", s2Id: "ME2", publicationDate: "2019-01" }).returning();
    const [desc] = await db.insert(papers).values({ title: "Desc", s2Id: "D2", publicationDate: "2021-01" }).returning();
    await db.insert(citations).values({
      citingId: desc.id, citedId: me.id, tier: "load", grade: 2, origin: "local", status: "auto", signals: { mentionCount: 2 },
    });
    // 후손이 본문에서 나를 언급
    await db.insert(citationMentions).values({
      citingId: desc.id, citedId: me.id, ord: 0, sentence: "Desc extends Me for scaling.", section: "intro",
    });
    const rel = await loadRelations(db, me.id);
    expect(rel.impacts).toHaveLength(1);
    expect(rel.impacts[0].paperId).toBe(desc.id);
    expect(rel.impacts[0].context).toBe("Desc extends Me for scaling.");
  });

  it("mention 없으면 유래는 references.intent, 파급은 reception.text로 폴백", async () => {
    const db = await createTestDb();
    const [me] = await db.insert(papers).values({ title: "Me", s2Id: "ME3", arxivId: "9999.00001", publicationDate: "2019-01" }).returning();
    const [anc] = await db.insert(papers).values({ title: "Anc", s2Id: "ANC3", publicationDate: "2017-01" }).returning();
    const [desc] = await db.insert(papers).values({ title: "Desc", s2Id: "DSC3", arxivId: "9999.00002", publicationDate: "2021-01" }).returning();
    await db.insert(citations).values([
      { citingId: me.id, citedId: anc.id, tier: "nominal", grade: 1, origin: "local", status: "auto", signals: {} },
      { citingId: desc.id, citedId: me.id, tier: "nominal", grade: 1, origin: "local", status: "auto", signals: {} },
    ]);
    // 유래 폴백: 내 references의 intents[0](anc s2 매칭 — W1-E24 단수 컬럼 제거)
    await db.insert(paperReferences).values({ paperId: me.id, citedS2Id: "ANC3", citedTitle: "Anc", intents: ["methodology"] });
    // 파급 폴백: 내 reception 중 citing이 desc(s2 매칭)
    await db.insert(paperReception).values({ paperId: me.id, source: "s2_context", text: "Desc uses Me as a strong baseline.", citingS2Id: "DSC3" });
    const rel = await loadRelations(db, me.id);
    expect(rel.origins[0].context).toBe("methodology");
    expect(rel.impacts[0].context).toBe("Desc uses Me as a strong baseline.");
  });
});
