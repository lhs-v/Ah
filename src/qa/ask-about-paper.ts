import { eq } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { createQaCall, type QaCall, type QaReply } from "@/qa/llm";
import { buildPaperContext } from "@/papers/context";

export function buildAskPrompt(input: {
  title: string | null;
  contextText: string;
  highlightText: string;
  page: number | null;
  question: string;
}): string {
  const ctx = input.contextText;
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
  call: QaCall = createQaCall(db),
): Promise<QaReply> {
  const [paper] = await db.select().from(papers).where(eq(papers.id, input.paperId));
  if (!paper) throw new Error(`paper ${input.paperId} not found`);
  const contextText = buildPaperContext(paper);
  const prompt = buildAskPrompt({
    title: paper.title,
    contextText,
    highlightText: input.highlightText,
    page: input.page,
    question: input.question,
  });
  // system 지시(한국어 강제)는 호출 모듈이 프롬프트 앞에 붙인다 — 공급자는 전역 정책의 주 · 폴백 공급자(2026-09-24 LLM 스택 통합 · 0084부터 claude · codex · agy 어느 것이든).
  const result = await call({
    system: "당신은 논문 읽기를 돕는 조수다. 반드시 한국어로만 답한다.",
    prompt,
  });
  if (!result.text?.trim()) throw new Error(`LLM 빈 응답 (${result.provider}/${result.model})`);
  return result;
}
