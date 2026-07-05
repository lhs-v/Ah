import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { buildAskPrompt, askAboutPaper } from "@/qa/ask-about-paper";

describe("buildAskPrompt", () => {
  it("제목, 문맥, 하이라이트(페이지), 질문을 포함한다", () => {
    const prompt = buildAskPrompt({
      title: "T", contextText: "본문", highlightText: "강조", page: 3, question: "왜?",
    });
    expect(prompt).toContain('논문 "T"');
    expect(prompt).toContain("본문");
    expect(prompt).toContain("(p.3)");
    expect(prompt).toContain('"강조"');
    expect(prompt).toContain("질문: 왜?");
  });

  it("문맥이 60000자를 넘으면 자르고 표식을 남긴다", () => {
    const prompt = buildAskPrompt({
      title: null, contextText: "a".repeat(70000), highlightText: "h", page: null, question: "q",
    });
    expect(prompt.length).toBeLessThan(62000);
    expect(prompt).toContain("[... 이하 생략 ...]");
  });
});

describe("askAboutPaper", () => {
  it("pages가 있으면 [p.N] 표식 문맥으로 프롬프트를 만든다", async () => {
    const db = await createTestDb();
    const [paper] = await db
      .insert(papers)
      .values({ title: "T", pages: ["one", "two"], fullText: "one\n\ntwo" })
      .returning();
    const provider = vi.fn(async () => ({ text: "답", provider: "ollama", model: "m" }));
    const result = await askAboutPaper(
      db,
      { paperId: paper.id, highlightText: "h", page: 2, question: "q" },
      provider,
    );
    expect(result.text).toBe("답");
    const req = (provider.mock.calls[0] as unknown as [{ prompt: string; system?: string }])[0];
    expect(req.prompt).toContain("[p.1]\none");
    expect(req.prompt).toContain("[p.2]\ntwo");
    // 로컬 모델의 언어 이탈 방지용 system 지시
    expect(req.system).toContain("한국어");
  });

  it("pages가 전부 빈 문자열이면(스캔본) fullText로 폴백한다", async () => {
    const db = await createTestDb();
    const [paper] = await db
      .insert(papers)
      .values({ pages: ["", "  "], fullText: "legacy text" })
      .returning();
    const provider = vi.fn(async () => ({ text: "답", provider: "ollama", model: "m" }));
    await askAboutPaper(db, { paperId: paper.id, highlightText: "h", page: null, question: "q" }, provider);
    expect((provider.mock.calls[0] as unknown as [{ prompt: string }])[0].prompt).toContain("legacy text");
  });

  it("pages가 없으면 fullText로 폴백한다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ fullText: "legacy text" }).returning();
    const provider = vi.fn(async () => ({ text: "답", provider: "ollama", model: "m" }));
    await askAboutPaper(db, { paperId: paper.id, highlightText: "h", page: null, question: "q" }, provider);
    expect((provider.mock.calls[0] as unknown as [{ prompt: string }])[0].prompt).toContain("legacy text");
  });

  it("paper가 없으면 throw", async () => {
    const db = await createTestDb();
    const provider = vi.fn();
    await expect(
      askAboutPaper(db, { paperId: randomUUID(), highlightText: "h", page: null, question: "q" }, provider),
    ).rejects.toThrow(/not found/);
  });

  it("프로바이더가 빈 답변을 주면 throw", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ fullText: "x" }).returning();
    const provider = vi.fn(async () => ({ text: "  ", provider: "ollama", model: "m" }));
    await expect(
      askAboutPaper(db, { paperId: paper.id, highlightText: "h", page: null, question: "q" }, provider),
    ).rejects.toThrow(/빈 응답/);
  });
});
