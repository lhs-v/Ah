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
      // S2 신원만 있는 줄 — 2026-11-25부터 수집 가능(서지만 있는 논문으로 들인다 · 버튼 글자 "+ 서지만 수집")
      { paperId: reader.id, citedS2Id: "X3", citedTitle: "S2 only", citedCitationCount: 5000 },
      // 신원이 하나도 없는 줄(PDF 서지 파싱) — 표시만
      { paperId: reader.id, citedTitle: "Info only", citedCitationCount: 7, source: "pdf" },
    ]);
    const rows = await paperReferencesView(db, reader.id);
    expect(rows.map((r) => r.state)).toEqual(["in_corpus", "collectable", "collectable", "collectable", "info_only"]);
    expect(rows[0]).toMatchObject({ corpusPaperId: known.id, tier: "load", grade: 2, mentionCount: 4 });
    // 수집 가능끼리는 인용수 내림차순 (S2만 5000 > OA 900 > arXiv 50)
    expect(rows.slice(1, 4).map((r) => r.citedTitle)).toEqual(["S2 only", "Collectable OA", "Collectable arXiv"]);
  });
  it("citations.signals의 sections·influential을 in_corpus 행에 통과시킨다(§1.9)", async () => {
    const db = await createTestDb();
    const [reader] = await db.insert(papers).values({ title: "Reader", s2Id: "R3", publicationDate: "2020-06" }).returning();
    const [known] = await db.insert(papers).values({ title: "Known", s2Id: "K3", publicationDate: "2017-06" }).returning();
    await db.insert(citations).values({
      citingId: reader.id, citedId: known.id, tier: "load", grade: 3, origin: "local", status: "auto",
      signals: { mentionCount: 5, influential: true, sections: ["method", "experiment"] },
    });
    await db.insert(paperReferences).values([
      { paperId: reader.id, citedS2Id: "K3", citedTitle: "Known", citedCitationCount: 100 },
    ]);
    const rows = await paperReferencesView(db, reader.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      state: "in_corpus", influential: true, mentionCount: 5, sections: ["method", "experiment"],
    });
  });

  it("refs에 없는 코퍼스 인용(citingId=이 논문)은 local_only 그룹으로 말미에 병합한다(§1.9)", async () => {
    const db = await createTestDb();
    const [reader] = await db.insert(papers).values({ title: "Reader", s2Id: "R4", publicationDate: "2020-06" }).returning();
    // refs로도 잡히는 코퍼스 논문
    const [listed] = await db.insert(papers).values({ title: "Listed", s2Id: "L4", publicationDate: "2018-01" }).returning();
    // 본문에서만 발견된 코퍼스 논문(참고문헌 목록엔 없음)
    const [bodyOnly] = await db.insert(papers).values({ title: "BodyOnly", s2Id: "B4", publicationDate: "2019-03" }).returning();
    // citations: reader → listed(목록 매칭), reader → bodyOnly(목록 밖 = local_only)
    await db.insert(citations).values([
      { citingId: reader.id, citedId: listed.id, tier: "nominal", grade: 1, origin: "local", status: "auto", signals: { mentionCount: 1 } },
      { citingId: reader.id, citedId: bodyOnly.id, tier: "load", grade: 2, origin: "local", status: "auto", signals: { mentionCount: 3, sections: ["method"] } },
    ]);
    // paperReferences: listed만 있음(bodyOnly는 없음 — local_only 유도)
    await db.insert(paperReferences).values([
      { paperId: reader.id, citedS2Id: "L4", citedTitle: "Listed", citedCitationCount: 50 },
    ]);
    const rows = await paperReferencesView(db, reader.id);
    expect(rows).toHaveLength(2);
    // 정렬: in_corpus(listed) → local_only(bodyOnly)
    expect(rows.map((r) => r.state)).toEqual(["in_corpus", "local_only"]);
    const local = rows.find((r) => r.state === "local_only")!;
    expect(local.corpusPaperId).toBe(bodyOnly.id);
    expect(local.citedTitle).toBe("BodyOnly");
    expect(local).toMatchObject({ grade: 2, tier: "load", sections: ["method"] });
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

  it("paper_references.source를 행에 통과시킨다(s2/pdf) — local_only 행은 source='local'(Task 4)", async () => {
    const db = await createTestDb();
    const [reader] = await db.insert(papers).values({ title: "Reader", s2Id: "R5", publicationDate: "2020-06" }).returning();
    const [bodyOnly] = await db.insert(papers).values({ title: "BodyOnly", s2Id: "B5", publicationDate: "2019-03" }).returning();
    await db.insert(citations).values([
      { citingId: reader.id, citedId: bodyOnly.id, tier: "load", grade: 2, origin: "local", status: "auto", signals: {} },
    ]);
    await db.insert(paperReferences).values([
      { paperId: reader.id, citedS2Id: "S2X", citedTitle: "S2 Sourced", citedCitationCount: 10, source: "s2" },
      { paperId: reader.id, citedArxivId: "1706.03762", citedTitle: "PDF Sourced", citedCitationCount: null, source: "pdf" },
    ]);
    const rows = await paperReferencesView(db, reader.id);
    const s2Row = rows.find((r) => r.citedTitle === "S2 Sourced")!;
    const pdfRow = rows.find((r) => r.citedTitle === "PDF Sourced")!;
    const localRow = rows.find((r) => r.state === "local_only")!;
    expect(s2Row.source).toBe("s2");
    expect(pdfRow.source).toBe("pdf");
    expect(localRow.source).toBe("local");
  });
});
