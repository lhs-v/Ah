import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, highlights, paperReception, citationMentions, attentionCross } from "@/db/schema";
import { ensureCrossFor, crossHitsByHighlight, receptionTexts, type WorldSentence } from "@/insights/cross-attention";
import type { Db } from "@/db/client";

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

// ── I1: 무매치 sentinel 행 — 2회째 재계산 스킵 ─────────────────────────────
describe("I1 — 무매치 논문 sentinel 행으로 신선도 판정", () => {
  it("무매치 2회 연속 ensureCrossFor → 2회째 worldSentences 로더 목 호출 수 1", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ title: "No-match paper" }).returning();
    // 세상 문장 없음 — 매칭 0이 보장됨
    // 하이라이트 1개(매칭 불가한 내용)
    await db.insert(highlights).values({
      paperId: paper.id, page: 1, position: {},
      selectedText: "completely unrelated text about quantum mechanics zxzxzx",
    });

    let callCount = 0;
    const mockLoader = async (_db: Db, _pid: string): Promise<WorldSentence[]> => {
      callCount++;
      return []; // 세상 문장 없음 → 매칭 0
    };

    // 1회: 재계산 + sentinel 저장
    const n1 = await ensureCrossFor(db, paper.id, mockLoader);
    expect(n1).toBe(0); // 매칭 없음
    expect(callCount).toBe(1); // 1회 로드

    // 2회: sentinel이 있으면 신선도 판정 통과 → 재계산 스킵
    const n2 = await ensureCrossFor(db, paper.id, mockLoader);
    expect(n2).toBe(0);
    expect(callCount).toBe(1); // 2회째 스킵 — 로더 재호출 없음
  });

  it("sentinel 행은 crossHitsByHighlight·crossCount 집계에서 제외된다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ title: "No-match paper 2" }).returning();
    await db.insert(highlights).values({
      paperId: paper.id, page: 1, position: {},
      selectedText: "completely unrelated zxzxzx quantum",
    });

    const mockLoader = async (_db: Db, _pid: string): Promise<WorldSentence[]> => [];
    await ensureCrossFor(db, paper.id, mockLoader);

    // sentinel이 crossHitsByHighlight에 나타나면 안 됨
    const hits = await crossHitsByHighlight(db, paper.id);
    expect(hits.size).toBe(0); // 매칭 없음 — sentinel 행은 포함 안 됨
  });
});

describe("동시 재계산 — 중복 차단", () => {
  it("Promise.all로 동시 ensureCrossFor 2회 호출 시 물리 행 수 = 논리 키 수", async () => {
    // PGlite는 직렬화되지만 유니크 제약 검증은 유효: 두 호출 모두 통과해야 하고 중복 행이 없어야 함.
    const { db, paper } = await seed();
    await db
      .insert(highlights)
      .values({ paperId: paper.id, page: 1, position: {}, selectedText: NEAR });

    // 동시 호출 — 유니크 복합 제약이 있어야 중복 삽입이 차단된다.
    const [n1, n2] = await Promise.all([
      ensureCrossFor(db, paper.id),
      ensureCrossFor(db, paper.id),
    ]);

    const rows = await db.select().from(attentionCross).where(eq(attentionCross.paperId, paper.id));

    // 논리 키(highlightId, source, refId) 기준 유일 조합 수.
    const logicalKeys = new Set(rows.map((r) => `${r.highlightId}:${r.source}:${r.refId}`));

    // 물리 행 수 = 논리 키 수 (중복 없음).
    expect(rows.length).toBe(logicalKeys.size);
    // 두 호출 모두 양의 결과(매칭 존재).
    expect(n1).toBeGreaterThanOrEqual(1);
    expect(n2).toBeGreaterThanOrEqual(1);
  });

  it("중복 시드 insert 직접 시도 시 유니크 제약으로 1행만 유지된다", async () => {
    // onConflictDoNothing 검증: 동일 (paperId, highlightId, source, refId) 재삽입 → 1행.
    const { db, paper } = await seed();
    const [hl] = await db
      .insert(highlights)
      .values({ paperId: paper.id, page: 1, position: {}, selectedText: NEAR })
      .returning();

    // 정상 삽입 1행.
    await db.insert(attentionCross).values({
      paperId: paper.id,
      highlightId: hl.id,
      source: "reception" as const,
      refId: "test-ref-1",
      score: 0.9,
      hlCount: 1,
    });

    // 동일 논리 키로 재삽입 → onConflictDoNothing 시 무시, 없으면 중복 오류.
    await db.insert(attentionCross).values({
      paperId: paper.id,
      highlightId: hl.id,
      source: "reception" as const,
      refId: "test-ref-1",
      score: 0.8, // 점수 달라도 논리 키 동일
      hlCount: 1,
    }).onConflictDoNothing();

    const rows = await db
      .select()
      .from(attentionCross)
      .where(eq(attentionCross.paperId, paper.id));

    // 유니크 제약 + onConflictDoNothing → 1행만.
    expect(rows.length).toBe(1);
    expect(rows[0].score).toBeCloseTo(0.9); // 첫 번째 삽입 값 보존.
  });
});
