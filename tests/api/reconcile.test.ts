import { describe, it, expect } from "vitest";
import { parseReconcileDecision } from "@/app/api/reconcile/validate";
import { decideCitation } from "@/app/api/reconcile/decide";
import { createTestDb } from "../helpers/db";
import { papers, citations, edges } from "@/db/schema";
import { eq, and } from "drizzle-orm";

describe("parseReconcileDecision — 결정 2형(07-18)", () => {
  it("신원형(approve)", () => {
    expect(parseReconcileDecision({ citingId: "a", citedId: "b", approve: true }))
      .toEqual({ citingId: "a", citedId: "b", decision: true });
  });
  it("성격형(tier)", () => {
    expect(parseReconcileDecision({ citingId: "a", citedId: "b", tier: "load" }))
      .toEqual({ citingId: "a", citedId: "b", decision: "load" });
    expect(parseReconcileDecision({ citingId: "a", citedId: "b", tier: "nominal" }))
      .toEqual({ citingId: "a", citedId: "b", decision: "nominal" });
    expect(parseReconcileDecision({ citingId: "a", citedId: "b", tier: "weird" })).toBeNull();
  });
  it("누락·비불리언·자기참조 거부", () => {
    expect(parseReconcileDecision({ citingId: "a", citedId: "b" })).toBeNull();
    expect(parseReconcileDecision({ citingId: "a", citedId: "a", approve: true })).toBeNull();
    expect(parseReconcileDecision(null)).toBeNull();
  });
});

// 씨앗 논문 2편 + pending citation 삽입 헬퍼
async function seedPendingCitation(db: Awaited<ReturnType<typeof createTestDb>>) {
  const [citing] = await db
    .insert(papers)
    .values({ title: "citing paper", publicationDate: "2022-06" })
    .returning();
  const [cited] = await db
    .insert(papers)
    .values({ title: "cited paper", publicationDate: "2020-03" })
    .returning();
  await db.insert(citations).values({
    citingId: citing.id,
    citedId: cited.id,
    tier: "load",
    origin: "local",
    status: "pending",
    grade: 1,
  });
  return { citing, cited };
}

describe("decideCitation 성격형(tier) — 연결 유지·티어만 확정(07-18)", () => {
  it("tier='load' → approved·tier=load·userTier 기록·needsLlm 해제(연결 파괴 없음)", async () => {
    const db = await createTestDb();
    const { citing, cited } = await seedPendingCitation(db);
    await db.update(citations).set({ tier: "nominal", signals: { needsLlm: true, llmJudged: true, llmTier: "nominal", llmConfidence: 0.6 } })
      .where(eq(citations.citingId, citing.id));
    const result = await decideCitation(db, citing.id, cited.id, "load");
    expect(result).toBe("approved");
    const [row] = await db.select().from(citations).where(eq(citations.citingId, citing.id));
    expect(row.status).toBe("approved"); // 거절이 아니다 — 연결 유지
    expect(row.tier).toBe("load");
    const sig = row.signals as Record<string, unknown>;
    expect(sig.userTier).toBe("load");
    expect(sig.needsLlm).toBe(false);
    expect(sig.llmTier).toBe("nominal"); // 판정 이력 보존
  });
  it("pending 아니면 not_pending", async () => {
    const db = await createTestDb();
    const { citing, cited } = await seedPendingCitation(db);
    await db.update(citations).set({ status: "approved" }).where(eq(citations.citingId, citing.id));
    expect(await decideCitation(db, citing.id, cited.id, "nominal")).toBe("not_pending");
  });
});

describe("decideCitation 통합 (PGlite)", () => {
  it("approve=true → status=approved, decidedAt not null, edges에 citation 행 생성", async () => {
    const db = await createTestDb();
    const { citing, cited } = await seedPendingCitation(db);

    const result = await decideCitation(db, citing.id, cited.id, true);
    expect(result).toBe("approved"); // 반환=결과 status — 라우트가 { ok, status } 계약 유지에 사용

    // (a) status='approved' + decidedAt not null
    const [row] = await db
      .select()
      .from(citations)
      .where(and(eq(citations.citingId, citing.id), eq(citations.citedId, cited.id)));
    expect(row.status).toBe("approved");
    expect(row.decidedAt).not.toBeNull();

    // (b) edges에 citation 행 생성 — orderedPair 정렬 기준
    const [src, dst] = [citing.id, cited.id].sort();
    const edgeRows = await db
      .select()
      .from(edges)
      .where(and(eq(edges.srcId, src), eq(edges.dstId, dst)));
    expect(edgeRows.some((e) => e.type === "citation")).toBe(true);
  });

  it("approve=true 후 pending 목록에서 소멸", async () => {
    const db = await createTestDb();
    const { citing, cited } = await seedPendingCitation(db);

    await decideCitation(db, citing.id, cited.id, true);

    // (c) pending 목록(GET과 동일 조건)에서 소멸
    const pending = await db.select().from(citations).where(eq(citations.status, "pending"));
    expect(pending).toHaveLength(0);
  });

  it("재호출 시 not_pending 반환", async () => {
    const db = await createTestDb();
    const { citing, cited } = await seedPendingCitation(db);

    await decideCitation(db, citing.id, cited.id, true);
    // (d) 재호출 시 not_pending
    const second = await decideCitation(db, citing.id, cited.id, true);
    expect(second).toBe("not_pending");
  });

  it("approve=false → status=rejected, edges에 citation 미생성", async () => {
    const db = await createTestDb();
    const { citing, cited } = await seedPendingCitation(db);

    const result = await decideCitation(db, citing.id, cited.id, false);
    expect(result).toBe("rejected"); // 반환=결과 status

    // status=rejected
    const [row] = await db
      .select()
      .from(citations)
      .where(and(eq(citations.citingId, citing.id), eq(citations.citedId, cited.id)));
    expect(row.status).toBe("rejected");

    // edges에 citation 행 미생성
    const [src, dst] = [citing.id, cited.id].sort();
    const edgeRows = await db
      .select()
      .from(edges)
      .where(and(eq(edges.srcId, src), eq(edges.dstId, dst)));
    expect(edgeRows.some((e) => e.type === "citation")).toBe(false);
  });
});
