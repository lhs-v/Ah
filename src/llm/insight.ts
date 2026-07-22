// ⚠️ 동결(W1-E25, 2026-07-22): edgeInsights 생성 경로 봉인 — POST /api/insights 라우트 제거됨.
//   위키 동결(07-14)과 같은 계열로, D-2c에서 "증거 문장 기반"으로 재설계해 부활 예정.
//   이 파일은 참조용 보존(어디서도 import되지 않음). edge_insights 테이블도 drop하지 않는다(schema.ts 주석).
import { and, eq } from "drizzle-orm";
import { papers, edgeInsights } from "@/db/schema";
import type { Db } from "@/db/client";
import { getProvider, type LlmProvider } from "./index";

const SYSTEM = "너는 AI 논문 인용 관계를 분석하는 도우미다. 반드시 한국어로, 군더더기 없이 한 문장만 답한다.";

/** 인용자(citing)가 피인용(cited)에게서 무엇을 가져왔는지 한 문장. 캐시 우선, 미스 시 LLM 1콜 후 저장. */
export async function generateInsight(
  db: Db,
  citingId: string,
  citedId: string,
  provider: LlmProvider = getProvider("insight"),
): Promise<string> {
  const [cached] = await db
    .select()
    .from(edgeInsights)
    .where(and(eq(edgeInsights.citingId, citingId), eq(edgeInsights.citedId, citedId)));
  if (cached) return cached.insight;

  const [citing] = await db.select().from(papers).where(eq(papers.id, citingId));
  const [cited] = await db.select().from(papers).where(eq(papers.id, citedId));
  if (!citing || !cited) throw new Error("insight: 논문을 찾을 수 없다");

  const prompt = [
    `인용하는 논문: "${citing.title}"`,
    `초록: ${(citing.abstract ?? "").slice(0, 600)}`,
    "",
    `인용되는(더 과거) 논문: "${cited.title}"`,
    `초록: ${(cited.abstract ?? "").slice(0, 600)}`,
    "",
    "질문: 인용하는 논문이 인용되는 논문에서 무엇을 가져왔거나 어떻게 발전시켰는가? 한국어 한 문장으로.",
  ].join("\n");

  const { text, model } = await provider({ system: SYSTEM, prompt, maxTokens: 200 });
  const insight = text.trim();
  if (!insight) throw new Error("insight: LLM 빈 출력");
  await db
    .insert(edgeInsights)
    .values({ citingId, citedId, insight, model })
    .onConflictDoNothing(); // 동시 요청 레이스 — 먼저 쓴 값을 아래서 re-read
  // 레이스에서 내 값이 밀렸을 수 있으니 저장된 값을 다시 읽어 반환(같은 엣지는 항상 같은 문자열)
  const [stored] = await db
    .select()
    .from(edgeInsights)
    .where(and(eq(edgeInsights.citingId, citingId), eq(edgeInsights.citedId, citedId)));
  return stored?.insight ?? insight;
}
