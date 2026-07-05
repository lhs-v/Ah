import { describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, paperReception, wikiPages, wikiLinks, activityLog } from "@/db/schema";
import { generateWiki } from "@/wiki/generate";
import type { CompleteRequest } from "@/llm/types";

const PAPER_MD = [
  "## TL;DR",
  "[[Transformer]]는 [[어텐션 메커니즘]]만으로 시퀀스를 변환한다.",
  "## 핵심 기여",
  "- RNN 제거",
  "## 방법",
  "본문",
  "## 한계",
  "본문",
  "## 평가와 반향",
  "후속 연구들이 방법론을 채택했다.",
].join("\n");

const CONCEPTS_JSON = JSON.stringify({
  pages: [
    { slug: "transformer", title: "Transformer", type: "concept", content: "[[어텐션 메커니즘]] 기반 구조." },
    { slug: "google-brain", title: "Google Brain", type: "entity", content: "연구 조직." },
  ],
});

/** 1번째 호출(논문 페이지) → 마크다운, 2번째 호출(개념) → JSON */
function fakeProvider() {
  let call = 0;
  const requests: CompleteRequest[] = [];
  const provider = vi.fn(async (req: CompleteRequest) => {
    requests.push(req);
    call += 1;
    return { text: call === 1 ? PAPER_MD : CONCEPTS_JSON, provider: "fake", model: "m" };
  });
  return { provider, requests };
}

async function seed(db: Awaited<ReturnType<typeof createTestDb>>) {
  const [paper] = await db
    .insert(papers)
    .values({ title: "Attention Is All You Need", status: "ready", fullText: "full text", s2Id: "abc" })
    .returning();
  await db.insert(paperReception).values({ paperId: paper.id, source: "s2_context", text: "We adopt [1]." });
  return paper;
}

describe("generateWiki", () => {
  it("논문 페이지를 만들고 [[링크]]로 wiki_links를 구축한다", async () => {
    const db = await createTestDb();
    const paper = await seed(db);
    const { provider, requests } = fakeProvider();
    await generateWiki(db, paper.id, provider);
    const pages = await db.select().from(wikiPages);
    const paperPage = pages.find((p) => p.type === "paper");
    expect(paperPage?.slug).toBe("paper-attention-is-all-you-need");
    expect(paperPage?.content).toContain("## 평가와 반향");
    const links = await db.select().from(wikiLinks).where(eq(wikiLinks.fromSlug, paperPage!.slug));
    expect(links.map((l) => l.toSlug).sort()).toEqual(["어텐션-메커니즘", "transformer"].sort());
    // 프롬프트 검증: 인용 컨텍스트와 스키마 문서가 들어갔다
    expect(requests[0].system).toContain("위키");
    expect(requests[0].prompt).toContain("We adopt [1].");
  });

  it("개념/엔티티 페이지를 upsert하고 activity_log를 남긴다", async () => {
    const db = await createTestDb();
    const paper = await seed(db);
    const { provider } = fakeProvider();
    await generateWiki(db, paper.id, provider);
    const pages = await db.select().from(wikiPages);
    expect(pages.map((p) => p.type).sort()).toEqual(["concept", "entity", "paper"]);
    const logs = await db.select().from(activityLog);
    expect(logs.length).toBeGreaterThanOrEqual(1);
    expect(logs[0].action).toBe("wiki_update");
  });

  it("재실행하면 페이지가 중복되지 않고 history가 쌓인다", async () => {
    const db = await createTestDb();
    const paper = await seed(db);
    await generateWiki(db, paper.id, fakeProvider().provider);
    await generateWiki(db, paper.id, fakeProvider().provider);
    const pages = await db.select().from(wikiPages);
    expect(pages.filter((p) => p.slug === "transformer")).toHaveLength(1);
    const paperPage = pages.find((p) => p.type === "paper")!;
    expect(paperPage.history.length).toBeGreaterThanOrEqual(2);
    const links = await db.select().from(wikiLinks);
    const keys = links.map((l) => `${l.fromSlug}→${l.toSlug}`);
    expect(new Set(keys).size).toBe(keys.length); // 중복 링크 없음
  });

  it("논문 페이지에 필수 섹션이 없으면 throw한다 (큐 재시도 대상)", async () => {
    const db = await createTestDb();
    const paper = await seed(db);
    const provider = vi.fn(async () => ({
      text: "섹션 구조를 무시한 자유 서술 요약문.",
      provider: "fake",
      model: "m",
    }));
    await expect(generateWiki(db, paper.id, provider)).rejects.toThrow(/섹션 누락/);
  });

  it("개념 호출의 JSON이 깨지면 throw한다 (큐 재시도 대상)", async () => {
    const db = await createTestDb();
    const paper = await seed(db);
    let call = 0;
    const provider = vi.fn(async () => {
      call += 1;
      return { text: call === 1 ? PAPER_MD : "JSON 아님 {{{", provider: "fake", model: "m" };
    });
    await expect(generateWiki(db, paper.id, provider)).rejects.toThrow(/JSON/);
  });

  it("paper가 없으면 throw", async () => {
    const db = await createTestDb();
    const { randomUUID } = await import("node:crypto");
    await expect(generateWiki(db, randomUUID(), fakeProvider().provider)).rejects.toThrow(/not found/);
  });

  it("기존 후보 페이지의 내용이 개념 호출 프롬프트에 포함된다 (보존·통합 계약)", async () => {
    const db = await createTestDb();
    const paper = await seed(db);
    await db.insert(wikiPages).values({
      slug: "transformer",
      type: "concept",
      title: "Transformer",
      content: "기존 트랜스포머 설명 본문입니다.",
    });
    const { provider, requests } = fakeProvider();
    await generateWiki(db, paper.id, provider);
    expect(requests[1].prompt).toContain("기존 트랜스포머 설명 본문입니다.");
  });

  it("```json 펜스로 감싼 응답도 파싱한다 (claude 경로)", async () => {
    const db = await createTestDb();
    const paper = await seed(db);
    let call = 0;
    const provider = vi.fn(async () => {
      call += 1;
      return {
        text: call === 1 ? PAPER_MD : "```json\n" + CONCEPTS_JSON + "\n```",
        provider: "fake",
        model: "m",
      };
    });
    await generateWiki(db, paper.id, provider);
    const pages = await db.select().from(wikiPages);
    expect(pages.find((p) => p.slug === "transformer")).toBeTruthy();
  });

  it("본문+인용 블록 합계가 60K 예산을 넘지 않는다 (ollama 앞잘림 회귀 방지)", async () => {
    const db = await createTestDb();
    const [paper] = await db
      .insert(papers)
      .values({ title: "Long Paper", status: "ready", fullText: "가".repeat(80_000), s2Id: "abc" })
      .returning();
    const longCtx = "긴 인용 문장입니다. ".repeat(30);
    await db.insert(paperReception).values(
      Array.from({ length: 30 }, () => ({ paperId: paper.id, source: "s2_context" as const, text: longCtx })),
    );
    const { provider, requests } = fakeProvider();
    await generateWiki(db, paper.id, provider);
    expect(requests[0].prompt.length).toBeLessThanOrEqual(63_000); // 60K + 지시문 여유
  });
});
