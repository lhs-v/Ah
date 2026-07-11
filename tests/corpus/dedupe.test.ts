import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import {
  papers, highlights, wikiPages, wikiLinks, milestoneProposals, edges, paperReferences, activityLog,
} from "@/db/schema";
import { mergePaperPair, dedupeByArxivId } from "@/corpus/dedupe";

describe("mergePaperPair", () => {
  it("highlights는 승자로 이관되고 패자 위키·엣지·참고문헌은 정리된다", async () => {
    const db = await createTestDb();
    const [winner] = await db.insert(papers).values({ title: "W", fullText: "본문" }).returning();
    const [loser] = await db.insert(papers).values({ title: "L" }).returning();
    const [third] = await db.insert(papers).values({ title: "T" }).returning();
    await db.insert(highlights).values({ paperId: loser.id, page: 1, position: {}, selectedText: "주석" });
    await db.insert(wikiPages).values({ slug: "paper-l", type: "paper", title: "L", content: "x", paperId: loser.id, history: [] });
    await db.insert(wikiLinks).values({ fromSlug: "paper-l", toSlug: "transformer" });
    const pair: [string, string] = loser.id <= third.id ? [loser.id, third.id] : [third.id, loser.id];
    await db.insert(edges).values({ srcId: pair[0], dstId: pair[1], type: "semantic", weight: 70 });
    await db.insert(paperReferences).values({ paperId: loser.id, citedArxivId: "1706.03762" });

    await mergePaperPair(db, winner.id, loser.id);

    expect(await db.select().from(papers).where(eq(papers.id, loser.id))).toHaveLength(0);
    const [hl] = await db.select().from(highlights);
    expect(hl.paperId).toBe(winner.id); // 사용자 주석 보존
    expect(await db.select().from(wikiPages)).toHaveLength(0);
    expect(await db.select().from(wikiLinks)).toHaveLength(0);
    expect(await db.select().from(paperReferences)).toHaveLength(0); // cascade
    const logs = await db.select().from(activityLog);
    expect(logs.some((l) => l.detail.includes("중복 병합"))).toBe(true);
  });

  it("승자의 빈 필드를 패자 것으로 보강하고 이정표 지위는 OR로 합친다", async () => {
    const db = await createTestDb();
    const [winner] = await db.insert(papers).values({ title: "W", corpusAxis: "award" }).returning();
    const [loser] = await db
      .insert(papers)
      .values({ title: "L", fullText: "패자 본문", pdfPath: "/tmp/l.pdf", s2Id: "s2-l", isMilestone: true })
      .returning();
    await mergePaperPair(db, winner.id, loser.id);
    const [after] = await db.select().from(papers).where(eq(papers.id, winner.id));
    expect(after.fullText).toBe("패자 본문");
    expect(after.pdfPath).toBe("/tmp/l.pdf");
    expect(after.s2Id).toBe("s2-l");
    expect(after.isMilestone).toBe(true);
    expect(after.corpusAxis).toBe("award"); // 승자 것 유지
  });

  it("패자의 pending 제안은 승자에 같은 액션 pending이 없으면 repoint된다", async () => {
    const db = await createTestDb();
    const [winner] = await db.insert(papers).values({ title: "W" }).returning();
    const [loser] = await db.insert(papers).values({ title: "L" }).returning();
    await db.insert(milestoneProposals).values({ paperId: loser.id, action: "promote", llmReason: "r", evidence: {} });
    await mergePaperPair(db, winner.id, loser.id);
    const props = await db.select().from(milestoneProposals);
    expect(props).toHaveLength(1);
    expect(props[0].paperId).toBe(winner.id);
  });

  it("승자에 같은 액션 pending이 이미 있으면 패자 제안은 cascade로 사라진다", async () => {
    const db = await createTestDb();
    const [winner] = await db.insert(papers).values({ title: "W" }).returning();
    const [loser] = await db.insert(papers).values({ title: "L" }).returning();
    await db.insert(milestoneProposals).values([
      { paperId: winner.id, action: "promote", llmReason: "w", evidence: {} },
      { paperId: loser.id, action: "promote", llmReason: "l", evidence: {} },
    ]);
    await mergePaperPair(db, winner.id, loser.id);
    const props = await db.select().from(milestoneProposals);
    expect(props).toHaveLength(1);
    expect(props[0].llmReason).toBe("w");
  });

  it("패자를 top-K에 갖던 제3 논문의 semantic 엣지가 병합 후 승자로 복원된다", async () => {
    const db = await createTestDb();
    // 임베딩이 같으면 코사인 1.0 — 서로의 top-K에 확실히 든다
    const vec = Array.from({ length: 8 }, (_, i) => (i % 2 ? 0.5 : 1));
    const [winner] = await db.insert(papers).values({ title: "W", fullText: "w" }).returning();
    const [loser] = await db.insert(papers).values({ title: "L" }).returning();
    const [third] = await db.insert(papers).values({ title: "X" }).returning();
    const { upsertEmbedding } = await import("@/embeddings/store");
    await upsertEmbedding(db, winner.id, "m", vec);
    await upsertEmbedding(db, loser.id, "m", vec);
    await upsertEmbedding(db, third.id, "m", vec);
    const { rebuildEdgesForPaper } = await import("@/graph/edges");
    await rebuildEdgesForPaper(db, third.id); // (X,loser)·(X,winner) semantic 생성
    await mergePaperPair(db, winner.id, loser.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "semantic"));
    const pair = rows.find(
      (r) =>
        (r.srcId === third.id && r.dstId === winner.id) || (r.srcId === winner.id && r.dstId === third.id),
    );
    expect(pair).toBeTruthy(); // X↔W 엣지 존속 (이웃 재계산 덕)
  });
});

describe("dedupeByArxivId", () => {
  it("같은 arxivId 그룹을 corpusAxis>fullText>연장자 규칙으로 병합한다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A-corpus", arxivId: "2005.14165", corpusAxis: "award" }).returning();
    await db.insert(papers).values({ title: "A-dup", arxivId: "2005.14165", fullText: "x" });
    await db.insert(papers).values({ title: "B", arxivId: "1706.03762" }); // 단독 — 무접촉
    const merged = await dedupeByArxivId(db);
    expect(merged).toBe(1);
    const rows = await db.select().from(papers);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.arxivId === "2005.14165")!.id).toBe(a.id); // corpusAxis 보유가 승자
  });

  it("중복이 없으면 no-op (부팅 idempotent)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "A", arxivId: "2005.14165" });
    expect(await dedupeByArxivId(db)).toBe(0);
    expect(await dedupeByArxivId(db)).toBe(0);
  });
});
