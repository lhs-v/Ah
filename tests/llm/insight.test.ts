import { describe, it, expect, vi } from "vitest";
import { createTestDb } from "../helpers/db";
import { generateInsight } from "@/llm/insight";
import { papers, edgeInsights } from "@/db/schema";
import type { LlmProvider } from "@/llm/types";

const CITING = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const CITED = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
async function seed(db: any) {
  await db.insert(papers).values([
    { id: CITING, title: "GPT-3", abstract: "few-shot", status: "ready" },
    { id: CITED, title: "Transformer", abstract: "attention", status: "ready" },
  ]);
}
const mock = (text: string): LlmProvider => vi.fn(async () => ({ text, provider: "mock", model: "m" }));

describe("generateInsight", () => {
  it("캐시 미스 시 LLM 호출 후 저장하고 반환한다", async () => {
    const db = await createTestDb();
    await seed(db);
    const provider = mock("어텐션 메커니즘을 언어모델에 차용");
    const out = await generateInsight(db, CITING, CITED, provider);
    expect(out).toBe("어텐션 메커니즘을 언어모델에 차용");
    expect(provider).toHaveBeenCalledOnce();
    const rows = await db.select().from(edgeInsights);
    expect(rows).toHaveLength(1);
  });

  it("캐시 히트 시 LLM을 호출하지 않는다", async () => {
    const db = await createTestDb();
    await seed(db);
    await db.insert(edgeInsights).values({ citingId: CITING, citedId: CITED, insight: "캐시됨", model: "old" });
    const provider = mock("새로");
    const out = await generateInsight(db, CITING, CITED, provider);
    expect(out).toBe("캐시됨");
    expect(provider).not.toHaveBeenCalled();
  });

  it("LLM이 빈 출력을 내면 throw하고 캐시하지 않는다", async () => {
    const db = await createTestDb();
    await seed(db);
    const provider = mock("   "); // 공백만
    await expect(generateInsight(db, CITING, CITED, provider)).rejects.toThrow();
    const rows = await db.select().from(edgeInsights);
    expect(rows).toHaveLength(0);
  });

  it("두 논문의 제목·초록을 프롬프트에 넣고 한국어 system 앵커를 쓴다", async () => {
    const db = await createTestDb();
    await seed(db);
    let seen: { system?: string; prompt: string } = { prompt: "" };
    const provider: LlmProvider = async (req) => { seen = req; return { text: "x", provider: "m", model: "m" }; };
    await generateInsight(db, CITING, CITED, provider);
    expect(seen.system).toContain("한국어");
    expect(seen.prompt).toContain("GPT-3");
    expect(seen.prompt).toContain("Transformer");
  });
});
