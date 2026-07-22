import { eq } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { getProvider } from "@/llm";
import type { CompleteResult, LlmProvider } from "@/llm/types";

// G-2d 기능 3 — 드래그→인라인 해설(SciSpace식). askAboutPaper와의 차이:
//  · 질문 입력이 없다(원클릭) — "이 구절을 해설하라"가 고정 과업.
//  · 문맥이 논문 전체(buildPaperContext)가 아니라 선택 스팬 ±주변(클라가 textmap flat에서
//    ±600자 슬라이스해 보냄) — 짧은 컨텍스트라 로컬 qwen에 최적, 기본 프로바이더 ollama.
// 이음매 주석(스펙): "서재 내 유사 논문"(같은 스팬 임베딩 검색)은 이번 범위 제외 — 붙인다면
// 이 모듈에서 embeddings(jsonb) 코사인 검색을 병렬 수행해 결과에 relatedPaperIds를 동봉한다.

export function buildExplainPrompt(input: {
  title: string | null;
  context: string;
  selection: string;
  page: number | null;
}): string {
  const where = input.page ? ` (p.${input.page})` : "";
  return [
    `다음은 논문 "${input.title ?? "제목 미상"}"의 본문 일부(선택 구절의 주변 문맥)이다:`,
    "",
    input.context,
    "",
    "---",
    `독자가 선택한 구절${where}: "${input.selection}"`,
    "",
    "위 문맥에 근거해 선택한 구절이 무슨 뜻인지, 왜 여기서 등장하는지 짧게 해설하라.",
    "용어는 풀어서 설명하되, 문맥에 없는 내용은 추측하지 말고 본문에 없으면 없다고 답하라.",
  ].join("\n");
}

export async function explainSelection(
  db: Db,
  input: { paperId: string; selection: string; context: string; page: number | null },
  provider: LlmProvider = getProvider("explain"),
): Promise<CompleteResult> {
  const [paper] = await db.select({ title: papers.title }).from(papers).where(eq(papers.id, input.paperId));
  if (!paper) throw new Error(`paper ${input.paperId} not found`);
  const prompt = buildExplainPrompt({
    title: paper.title,
    context: input.context,
    selection: input.selection,
    page: input.page,
  });
  // system: 한국어 강제(qwen 언어 이탈 방지 — ask 경로 동형) + 문맥 밖 추측 금지.
  const result = await provider({
    system: "당신은 논문 읽기를 돕는 조수다. 반드시 한국어로만 답한다. 주어진 문맥 밖 내용은 추측하지 않는다.",
    prompt,
    maxTokens: 768,
  });
  if (!result.text?.trim()) throw new Error(`LLM 빈 응답 (${result.provider}/${result.model})`);
  return result;
}
