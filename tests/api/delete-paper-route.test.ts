/** DELETE /api/papers/[id] 로직 — 404·삭제 성공·미리보기 count. */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { deletePaperRouteLogic, deletePreview } from "@/app/api/papers/[id]/logic";
import { papers, highlights, citations } from "@/db/schema";
import { eq } from "drizzle-orm";

describe("deletePaperRouteLogic", () => {
  it("존재하는 논문은 삭제 성공", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    expect(await deletePaperRouteLogic(db, p.id)).toEqual({ ok: true });
    expect(await db.select().from(papers).where(eq(papers.id, p.id))).toHaveLength(0);
  });
  it("없는 논문은 404", async () => {
    const db = await createTestDb();
    expect(await deletePaperRouteLogic(db, "99999999-9999-9999-9999-999999999999")).toEqual({ ok: false, status: 404, error: "not_found", message: "논문 없음" });
  });
});

describe("deletePreview", () => {
  it("함께 사라지는 개수를 센다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "대상", status: "ready" }).returning();
    const [r] = await db.insert(papers).values({ title: "타", status: "ready" }).returning();
    await db.insert(highlights).values([
      { paperId: p.id, page: 1, position: {}, selectedText: "a" },
      { paperId: p.id, page: 2, position: {}, selectedText: "b" },
    ]);
    await db.insert(citations).values({ citingId: p.id, citedId: r.id, tier: "nominal", grade: 0, signals: {}, origin: "local", status: "auto" });
    const pv = await deletePreview(db, p.id);
    // 동결 wiki_pages(0행)는 미리보기에서 세지 않는다 — 빈 테이블을 읽는 경로를 없앤다.
    expect(pv).toEqual({ title: "대상", highlights: 2, citations: 1 });
  });
  it("없는 논문은 null", async () => {
    const db = await createTestDb();
    expect(await deletePreview(db, "99999999-9999-9999-9999-999999999999")).toBeNull();
  });
});
