import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, citations, myAreas, classifyInbox } from "@/db/schema";
import { buildFactPackage, buildSystemPackage } from "@/notes/context-package";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => { db = await createTestDb(); });

describe("context-package", () => {
  it("buildFactPackage: 직계 인용 이웃(양방향)을 제목·연도·방향으로 반환한다", async () => {
    const [a] = await db.insert(papers).values({ title: "A", status: "ready", publicationDate: "2020-01" }).returning();
    const [b] = await db.insert(papers).values({ title: "B", status: "ready", publicationDate: "2022-05" }).returning();
    // B가 A를 인용(citing=B, cited=A — §6b 방향 규약)
    await db.insert(citations).values({ citingId: b.id, citedId: a.id, tier: "load", grade: 1, origin: "local", status: "auto", signals: {} });
    const pkgB = await buildFactPackage(db, b.id);
    expect(pkgB.neighbors).toEqual([{ title: "A", year: "2020-01", relation: "cites" }]);
    const pkgA = await buildFactPackage(db, a.id);
    expect(pkgA.neighbors).toEqual([{ title: "B", year: "2022-05", relation: "cited_by" }]);
  });

  it("buildSystemPackage: Area 전체·거절 피드(해당 논문 note_* rejected)를 담는다", async () => {
    await db.insert(myAreas).values({ slug: "lm", name: "NLP·LLM", hue: "#6f9dff" });
    // merged Area는 Pass B 후보에서 제외 — 병합돼 사라진 Area 제안 차단(Task 4 자가 리뷰 ①)
    await db.insert(myAreas).values({ slug: "old-nlp", name: "구 NLP", hue: "#aaaaaa", status: "merged" });
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(classifyInbox).values({
      kind: "note_area_suggest", status: "rejected",
      payload: { paperId: p.id, slug: "vision", reason: "오판" },
    });
    const pkg = await buildSystemPackage(db, p.id);
    expect(pkg.areas).toEqual([{ slug: "lm", name: "NLP·LLM" }]);
    expect(pkg.rejectedRecent).toEqual([{ kind: "note_area_suggest", slug: "vision" }]);
  });
});
