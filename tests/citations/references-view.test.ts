import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperReferences, citations } from "@/db/schema";
import { paperReferencesView } from "@/citations/references-view";

describe("paperReferencesView — 3상태·코퍼스 매칭·티어 동반 (§3.1)", () => {
  it("코퍼스 보유(in_corpus, 티어 동반) > 수집 가능 > 표시만 순으로 정렬한다", async () => {
    const db = await createTestDb();
    const [reader] = await db.insert(papers).values({ title: "Reader", s2Id: "R", publicationDate: "2020-06" }).returning();
    const [known] = await db.insert(papers).values({ title: "Known", s2Id: "K", arxivId: "1706.03762", publicationDate: "2017-06" }).returning();
    await db.insert(citations).values({ citingId: reader.id, citedId: known.id, tier: "load", grade: 2, origin: "local", status: "auto", signals: { mentionCount: 4 } });
    await db.insert(paperReferences).values([
      { paperId: reader.id, citedS2Id: "K", citedTitle: "Known", citedCitationCount: 100 },
      { paperId: reader.id, citedS2Id: "X1", citedTitle: "Collectable OA", citedCitationCount: 900, citedOpenAccessPdfUrl: "https://oa/x1" },
      { paperId: reader.id, citedS2Id: "X2", citedArxivId: "2001.00001", citedTitle: "Collectable arXiv", citedCitationCount: 50 },
      { paperId: reader.id, citedS2Id: "X3", citedTitle: "Info only", citedCitationCount: 5000 },
    ]);
    const rows = await paperReferencesView(db, reader.id);
    expect(rows.map((r) => r.state)).toEqual(["in_corpus", "collectable", "collectable", "info_only"]);
    expect(rows[0]).toMatchObject({ corpusPaperId: known.id, tier: "load", grade: 2, mentionCount: 4 });
    // 수집 가능끼리는 인용수 내림차순 (OA 900 > arXiv 50)
    expect(rows[1].citedTitle).toBe("Collectable OA");
  });
  it("citedArxivId로도 코퍼스 매칭한다(S2 ID 불일치 대비)", async () => {
    const db = await createTestDb();
    const [reader] = await db.insert(papers).values({ title: "Reader", s2Id: "R2", publicationDate: "2020-06" }).returning();
    // known 논문: s2Id가 다르지만 arxivId 동일
    const [known] = await db.insert(papers).values({ title: "Known", s2Id: "K_DIFFERENT", arxivId: "1706.03762", publicationDate: "2017-06" }).returning();
    await db.insert(citations).values({ citingId: reader.id, citedId: known.id, tier: "nominal", grade: 1, origin: "s2", status: "auto", signals: {} });
    await db.insert(paperReferences).values([
      // citedS2Id가 "WRONG_S2"로 불일치하지만 citedArxivId가 "1706.03762"로 매칭됨
      { paperId: reader.id, citedS2Id: "WRONG_S2", citedArxivId: "1706.03762", citedTitle: "Known via arXiv", citedCitationCount: 200 },
    ]);
    const rows = await paperReferencesView(db, reader.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe("in_corpus");
    expect(rows[0].corpusPaperId).toBe(known.id);
    expect(rows[0].tier).toBe("nominal");
  });
});
