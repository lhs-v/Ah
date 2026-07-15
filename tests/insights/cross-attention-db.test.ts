import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, highlights, paperReception, citationMentions, attentionCross } from "@/db/schema";
import { ensureCrossFor, crossHitsByHighlight, receptionTexts } from "@/insights/cross-attention";

const NEAR = "The Transformer relies entirely on self-attention mechanisms.";

async function seed() {
  const db = await createTestDb();
  const [paper] = await db.insert(papers).values({ title: "P" }).returning();
  // 세상 문장: reception 1(근접) + reception 1(무관).
  await db.insert(paperReception).values([
    { paperId: paper.id, source: "s2_context", text: NEAR, citingTitle: "Citing Paper A" },
    { paperId: paper.id, source: "s2_context", text: "We study protein folding with graph networks.", citingTitle: "B" },
  ]);
  return { db, paper };
}

describe("ensureCrossFor — lazy 재계산", () => {
  it("근접 하이라이트에 대해 교차 캐시를 채운다", async () => {
    const { db, paper } = await seed();
    const [hl] = await db
      .insert(highlights)
      .values({ paperId: paper.id, page: 1, position: {}, selectedText: "The Transformer relies entirely on self attention mechanisms" })
      .returning();

    const n = await ensureCrossFor(db, paper.id);
    expect(n).toBeGreaterThanOrEqual(1);
    const rows = await db.select().from(attentionCross).where(eq(attentionCross.paperId, paper.id));
    expect(rows.length).toBe(n);
    expect(rows.every((r) => r.highlightId === hl.id)).toBe(true);
    expect(rows.every((r) => r.source === "reception")).toBe(true);
  });

  it("하이라이트가 없으면 0을 반환하고 잔여 캐시를 비운다", async () => {
    const { db, paper } = await seed();
    // 캐시에 가짜 행을 심어 정리되는지 확인(FK 위해 실제 highlight로 삽입 후 삭제).
    const [hl] = await db
      .insert(highlights)
      .values({ paperId: paper.id, page: 1, position: {}, selectedText: NEAR })
      .returning();
    await ensureCrossFor(db, paper.id);
    expect((await db.select().from(attentionCross)).length).toBeGreaterThan(0);
    await db.delete(highlights).where(eq(highlights.id, hl.id));

    const n = await ensureCrossFor(db, paper.id);
    expect(n).toBe(0);
    expect((await db.select().from(attentionCross)).length).toBe(0);
  });

  it("멱등: 변화 없으면 재계산하지 않고 기존 수를 반환(전량 교체 없음)", async () => {
    const { db, paper } = await seed();
    await db
      .insert(highlights)
      .values({ paperId: paper.id, page: 1, position: {}, selectedText: NEAR })
      .returning();
    const first = await ensureCrossFor(db, paper.id);
    const before = await db.select().from(attentionCross);
    const second = await ensureCrossFor(db, paper.id);
    expect(second).toBe(first);
    const after = await db.select().from(attentionCross);
    // 캐시 id가 보존됨(전량 교체 안 함 = fresh 경로).
    expect(new Set(after.map((r) => r.id))).toEqual(new Set(before.map((r) => r.id)));
  });

  it("하이라이트 삭제 후 재호출하면 해당 교차가 사라진다(집합 변화 감지)", async () => {
    const { db, paper } = await seed();
    const [hl] = await db
      .insert(highlights)
      .values({ paperId: paper.id, page: 1, position: {}, selectedText: NEAR })
      .returning();
    await ensureCrossFor(db, paper.id);
    // highlights.createdAt 는 안 바뀌지만 집합이 줄어드는 케이스: 두 번째 하이라이트를 추가했다 지운다.
    const [hl2] = await db
      .insert(highlights)
      .values({ paperId: paper.id, page: 2, position: {}, selectedText: NEAR })
      .returning();
    await ensureCrossFor(db, paper.id);
    expect((await db.select().from(attentionCross)).some((r) => r.highlightId === hl2.id)).toBe(true);
    await db.delete(highlights).where(eq(highlights.id, hl2.id));
    await ensureCrossFor(db, paper.id);
    const rows = await db.select().from(attentionCross);
    expect(rows.some((r) => r.highlightId === hl2.id)).toBe(false);
    expect(rows.some((r) => r.highlightId === hl.id)).toBe(true);
  });
});

describe("crossHitsByHighlight — 참조 해소", () => {
  it("교차 행을 원문 문장으로 조인해 highlightId별로 묶는다", async () => {
    const { db, paper } = await seed();
    const [hl] = await db
      .insert(highlights)
      .values({ paperId: paper.id, page: 1, position: {}, selectedText: NEAR })
      .returning();
    await ensureCrossFor(db, paper.id);
    const map = await crossHitsByHighlight(db, paper.id);
    const hits = map.get(hl.id);
    expect(hits).toBeDefined();
    expect(hits!.length).toBeGreaterThanOrEqual(1);
    // 원문 텍스트가 실제로 결합됨(캐시엔 없던 text).
    expect(hits![0].text).toContain("Transformer");
    expect(hits![0].origin).toBe("Citing Paper A");
  });
});

describe("mention 경로", () => {
  it("citation_mentions 문장도 세상 문장으로 매칭된다", async () => {
    const db = await createTestDb();
    const [citing] = await db.insert(papers).values({ title: "citing" }).returning();
    const [cited] = await db.insert(papers).values({ title: "cited" }).returning();
    await db.insert(citationMentions).values({
      citingId: citing.id,
      citedId: cited.id,
      ord: 0,
      sentence: NEAR,
      section: "method",
    });
    await db
      .insert(highlights)
      .values({ paperId: citing.id, page: 1, position: {}, selectedText: NEAR })
      .returning();
    const n = await ensureCrossFor(db, citing.id);
    expect(n).toBeGreaterThanOrEqual(1);
    const rows = await db.select().from(attentionCross).where(eq(attentionCross.source, "mention"));
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });
});

describe("receptionTexts", () => {
  it("논문의 reception 텍스트 목록을 반환한다(공백 제외)", async () => {
    const { db, paper } = await seed();
    const texts = await receptionTexts(db, paper.id);
    expect(texts.length).toBe(2);
    expect(texts).toContain(NEAR);
  });
});
