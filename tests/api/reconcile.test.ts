import { describe, it, expect } from "vitest";
import { parseReconcileDecision } from "@/app/api/reconcile/validate";
import { decideCitation } from "@/app/api/reconcile/decide";
import { createTestDb } from "../helpers/db";
import { papers, citations } from "@/db/schema";
import { loadGraph2 } from "@/graph/query2";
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
  it("이미 사용자 판정(approved)이면 not_pending", async () => {
    const db = await createTestDb();
    const { citing, cited } = await seedPendingCitation(db);
    await db.update(citations).set({ status: "approved" }).where(eq(citations.citingId, citing.id));
    expect(await decideCitation(db, citing.id, cited.id, "nominal")).toBe("not_pending");
  });
  it("auto 규칙 미판정 행(needsLlm=true)도 성격형 결정을 받는다 — 2026-09-24 judge 은퇴 뒤 인용 중요도 덱의 공급원", async () => {
    const db = await createTestDb();
    const { citing, cited } = await seedPendingCitation(db);
    await db.update(citations).set({ status: "auto", tier: "nominal", signals: { needsLlm: true, mentionCount: 0 } })
      .where(eq(citations.citingId, citing.id));
    expect(await decideCitation(db, citing.id, cited.id, "load")).toBe("approved");
    const [row] = await db.select().from(citations).where(eq(citations.citingId, citing.id));
    expect(row).toMatchObject({ status: "approved", tier: "load" });
    expect(row.signals).toMatchObject({ userTier: "load", needsLlm: false });
    // 신원형(approve)은 여전히 pending만 — auto 행에 승인/거절은 뜻이 없다
    await db.update(citations).set({ status: "auto" }).where(eq(citations.citingId, citing.id));
    expect(await decideCitation(db, citing.id, cited.id, true)).toBe("not_pending");
  });
});

describe("decideCitation 통합 (PGlite)", () => {
  it("approve=true → status=approved, decidedAt not null, 지도에 즉시 반영(citations 직읽기)", async () => {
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

    // (b) 07-18 단일 원천화 — 캐시 재파생 없이 지도 로드가 곧바로 cites 링크를 본다
    const g = await loadGraph2(db);
    const link = g.links.find((l) => l.type === "cites");
    expect(link).toMatchObject({ source: citing.id, target: cited.id, directed: true });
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

  it("approve=false → status=rejected, 지도에서 즉시 소멸(citations 직읽기)", async () => {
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

    // rejected는 auto/approved 필터 밖 — 지도 로드에 cites 링크 없음
    const g = await loadGraph2(db);
    expect(g.links.filter((l) => l.type === "cites")).toHaveLength(0);
  });
});
