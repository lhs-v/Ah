import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, methods, paperMethods } from "@/db/schema";
import { mergeMethod } from "@/notes/merge-method";

describe("merge-method", () => {
  it("from 개념을 to로 병합 — paper_methods 재지정·alias 흡수·from merged", async () => {
    const db = await createTestDb();
    const [to] = await db.insert(methods).values({ cwcId: "c1", name: "Multi-latent Attention (MLA)", slug: "multi-latent-attention-mla" }).returning();
    const [from] = await db.insert(methods).values({ name: "Multi-latent Attention", slug: "multi-latent-attention", origin: "promoted", aliases: ["mla-old"] }).returning();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: from.id, source: "note" });

    const res = await mergeMethod(db, from.id, to.id);
    expect(res.ok).toBe(true);
    // paper_methods가 to로 재지정
    const links = await db.select().from(paperMethods).where(eq(paperMethods.methodId, to.id));
    expect(links).toHaveLength(1);
    expect(await db.select().from(paperMethods).where(eq(paperMethods.methodId, from.id))).toHaveLength(0);
    // from의 slug·name·aliases가 to.aliases로 흡수
    const [toAfter] = await db.select().from(methods).where(eq(methods.id, to.id));
    expect(toAfter.aliases).toContain("multi-latent-attention");
    expect(toAfter.aliases).toContain("mla-old");
    // from은 merged
    const [fromAfter] = await db.select().from(methods).where(eq(methods.id, from.id));
    expect(fromAfter.status).toBe("merged");
  });

  it("이미 to에 링크가 있으면 중복 삽입 없이 재지정(onConflictDoNothing)", async () => {
    const db = await createTestDb();
    const [to] = await db.insert(methods).values({ cwcId: "c1", name: "A", slug: "a" }).returning();
    const [from] = await db.insert(methods).values({ name: "A2", slug: "a2", origin: "promoted" }).returning();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(paperMethods).values([{ paperId: p.id, methodId: to.id, source: "cwc" }, { paperId: p.id, methodId: from.id, source: "note" }]);
    const res = await mergeMethod(db, from.id, to.id);
    expect(res.ok).toBe(true);
    expect(await db.select().from(paperMethods).where(eq(paperMethods.methodId, to.id))).toHaveLength(1);
  });

  it("from==to 또는 미존재는 error", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ cwcId: "c1", name: "A", slug: "a" }).returning();
    expect((await mergeMethod(db, m.id, m.id)).ok).toBe(false);
    expect((await mergeMethod(db, m.id, "00000000-0000-0000-0000-000000000000")).ok).toBe(false);
  });

  it("이미 merged인 from 또는 to로는 병합 불가", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(methods).values({ cwcId: "c1", name: "A", slug: "a" }).returning();
    const [c] = await db.insert(methods).values({ name: "C", slug: "c", origin: "promoted", status: "merged" }).returning();
    expect((await mergeMethod(db, c.id, a.id)).ok).toBe(false); // from이 이미 merged
    expect((await mergeMethod(db, a.id, c.id)).ok).toBe(false); // to가 이미 merged(dead target)
  });
});
