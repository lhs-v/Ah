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

  it("다른 논문이 같은 slug를 이미 점유하면 throw 없이 접미사로 유일화한다 (이정표↔업로드 중복)", async () => {
    const db = await createTestDb();
    // 이정표 M이 이미 slug를 점유
    const [m] = await db
      .insert(papers)
      .values({ kind: "milestone", title: "Same Title", status: "ready" })
      .returning();
    await db.insert(wikiPages).values({
      slug: "paper-same-title",
      type: "paper",
      title: "Same Title",
      content: "이정표 페이지",
      paperId: m.id,
      history: [],
    });
    // 사용자가 같은 제목의 논문 U를 업로드 → U의 위키 생성 시 같은 slug 충돌
    const [u] = await db
      .insert(papers)
      .values({ kind: "uploaded", title: "Same Title", status: "ready" })
      .returning();

    // throw하지 않아야 한다
    await generateWiki(db, u.id, fakeProvider);

    const paperPages = await db.select().from(wikiPages).where(eq(wikiPages.type, "paper"));
    // M과 U 두 페이지가 모두 보존됨 (병합은 백로그)
    expect(paperPages.length).toBe(2);
    const uPage = paperPages.find((pg) => pg.paperId === u.id);
    const mPage = paperPages.find((pg) => pg.paperId === m.id);
    expect(mPage?.slug).toBe("paper-same-title"); // 기존 이정표 slug 보존
    expect(uPage?.slug).not.toBe("paper-same-title"); // U는 접미사로 유일화
    expect(uPage?.slug).toContain("paper-same-title");
    expect(uPage?.content).toContain("새 요약"); // U의 실제 생성 내용이 저장됨(삼켜지지 않음)
  });
});
