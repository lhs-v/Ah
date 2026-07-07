import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { generateWiki } from "@/wiki/generate";
import { papers, wikiPages, wikiLinks } from "@/db/schema";
import type { LlmProvider } from "@/llm/types";

// 논문 페이지 호출(A)엔 섹션 포함 마크다운, 개념 호출(B)엔 빈 pages JSON을 준다
const fakeProvider: LlmProvider = async (req) => {
  const isConcepts = req.prompt.includes("개념/엔티티 페이지를 생성");
  return {
    text: isConcepts
      ? JSON.stringify({ pages: [] })
      : "## TL;DR\n새 요약\n\n## 핵심 기여\nx\n\n## 방법\nx\n\n## 한계\nx\n\n## 평가와 반향\nx",
    provider: "fake",
    model: "fake",
  };
};

describe("generateWiki paperId 기준 upsert", () => {
  it("기존 이정표 페이지를 제목 변경 후에도 rename하여 갱신(중복 미생성)", async () => {
    const db = await createTestDb();
    // 이정표: 시드 제목으로 페이지가 이미 있고, 이후 title이 arXiv 제목으로 바뀐 상태 모사
    const [p] = await db
      .insert(papers)
      .values({ kind: "milestone", title: "New Arxiv Title", status: "ready" })
      .returning();
    await db.insert(wikiPages).values({
      slug: "paper-old-seed-title",
      type: "paper",
      title: "Old Seed Title",
      content: "## TL;DR\n옛 시드",
      paperId: p.id,
      history: [],
    });

    await generateWiki(db, p.id, fakeProvider);

    const paperPages = await db.select().from(wikiPages).where(eq(wikiPages.type, "paper"));
    // 중복이 아니라 1개여야 한다
    expect(paperPages.length).toBe(1);
    expect(paperPages[0].paperId).toBe(p.id);
    expect(paperPages[0].content).toContain("새 요약");
    // slug는 새 제목 기준으로 갱신
    expect(paperPages[0].slug).toBe("paper-new-arxiv-title");
    // 옛 slug로 걸린 wiki_links는 남지 않아야
    const oldLinks = await db.select().from(wikiLinks).where(eq(wikiLinks.fromSlug, "paper-old-seed-title"));
    expect(oldLinks.length).toBe(0);
  });

  it("기존 페이지가 없으면 새로 만든다", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ kind: "uploaded", title: "Fresh Paper", status: "ready" })
      .returning();
    await generateWiki(db, p.id, fakeProvider);
    const paperPages = await db.select().from(wikiPages).where(eq(wikiPages.type, "paper"));
    expect(paperPages.length).toBe(1);
    expect(paperPages[0].slug).toBe("paper-fresh-paper");
  });
});
