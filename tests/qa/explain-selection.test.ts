import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { buildExplainPrompt, explainSelection } from "@/qa/explain-selection";
import { getProvider } from "@/llm";

// G-2d 기능 3 — 드래그→인라인 해설(SciSpace식): 질문 입력 없이 선택 스팬+주변 문맥만으로 즉시 해설.

describe("buildExplainPrompt", () => {
  it("제목·주변 문맥·선택 구절(페이지)·추측 금지 지시를 포함한다", () => {
    const prompt = buildExplainPrompt({ title: "T", context: "앞뒤 문맥", selection: "선택 구절", page: 5 });
    expect(prompt).toContain('논문 "T"');
    expect(prompt).toContain("앞뒤 문맥");
    expect(prompt).toContain("(p.5)");
    expect(prompt).toContain('"선택 구절"');
    expect(prompt).toContain("없다고");
  });
});

describe("explainSelection", () => {
  it("프로바이더에 한국어 강제 system과 문맥 프롬프트를 넘기고 해설을 돌려준다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ title: "T" }).returning();
    const provider = vi.fn(async () => ({ text: "해설", provider: "ollama", model: "m" }));
    const result = await explainSelection(
      db,
      { paperId: paper.id, selection: "s", context: "ctx", page: 1 },
      provider,
    );
    expect(result.text).toBe("해설");
    const req = (provider.mock.calls[0] as unknown as [{ prompt: string; system?: string }])[0];
    expect(req.prompt).toContain("ctx");
    expect(req.system).toContain("한국어");
    expect(req.system).toContain("추측");
  });

  it("paper가 없으면 throw", async () => {
    const db = await createTestDb();
    await expect(
      explainSelection(db, { paperId: randomUUID(), selection: "s", context: "c", page: null }, vi.fn()),
    ).rejects.toThrow(/not found/);
  });

  it("빈 응답이면 throw", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ title: "T" }).returning();
    const provider = vi.fn(async () => ({ text: " ", provider: "ollama", model: "m" }));
    await expect(
      explainSelection(db, { paperId: paper.id, selection: "s", context: "c", page: null }, provider),
    ).rejects.toThrow(/빈 응답/);
  });
});

describe("getProvider(\"explain\")", () => {
  it("기본은 ollama, env로 오버라이드 가능", () => {
    vi.stubEnv("LLM_PROVIDER_EXPLAIN", "");
    expect(() => getProvider("explain")).not.toThrow();
    vi.unstubAllEnvs();
  });
});
