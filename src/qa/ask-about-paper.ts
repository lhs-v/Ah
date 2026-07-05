import { eq } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { getProvider } from "@/llm";
import type { CompleteResult, LlmProvider } from "@/llm/types";

const MAX_CONTEXT_CHARS = 60_000;

export function buildAskPrompt(input: {
  title: string | null;
  contextText: string;
  highlightText: string;
  page: number | null;
  question: string;
}): string {
  const ctx =
    input.contextText.length > MAX_CONTEXT_CHARS
      ? `${input.contextText.slice(0, MAX_CONTEXT_CHARS)}\n\n[... 이하 생략 ...]`
      : input.contextText;
  const where = input.page ? ` (p.${input.page})` : "";
  return [
    `다음은 논문 "${input.title ?? "제목 미상"}"의 본문이다:`,
    "",
    ctx,
    "",
    "---",
    `독자가 하이라이트한 문구${where}: "${input.highlightText}"`,
    "",
    `질문: ${input.question}`,
    "",
    "논문 내용에 근거해서 한국어로 답하라. 논문에 없는 내용이면 없다고 답하라.",
  ].join("\n");
}

export async function askAboutPaper(
  db: Db,
  input: { paperId: string; highlightText: string; page: number | null; question: string },
  provider: LlmProvider = getProvider("qa"),
): Promise<CompleteResult> {
  const [paper] = await db.select().from(papers).where(eq(papers.id, input.paperId));
  if (!paper) throw new Error(`paper ${input.paperId} not found`);
  // some(p => p.trim()): 스캔본 PDF는 pages가 ["","",...]로 오므로 length 체크만으로는 부족
  const contextText = paper.pages?.some((p) => p.trim())
    ? paper.pages.map((p, i) => `[p.${i + 1}]\n${p}`).join("\n\n")
    : (paper.fullText ?? "");
  const prompt = buildAskPrompt({
    title: paper.title,
    contextText,
    highlightText: input.highlightText,
    page: input.page,
    question: input.question,
  });
  // system으로 한국어를 강제 — 로컬 모델(qwen)이 프롬프트 내 지시만으로는 중국어로 이탈하는 사례 있음
  const result = await provider({
    system: "당신은 논문 읽기를 돕는 조수다. 반드시 한국어로만 답한다.",
    prompt,
    maxTokens: 1024,
  });
  if (!result.text?.trim()) throw new Error(`LLM 빈 응답 (${result.provider}/${result.model})`);
  return result;
}
