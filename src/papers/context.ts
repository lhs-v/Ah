export const MAX_CONTEXT_CHARS = 60_000; // ollama num_ctx=32768과 짝 — 초과 시 서버가 프롬프트를 앞에서 자른다

/** 논문 본문을 LLM 프롬프트용 문맥으로 조립한다. QA(ask)와 위키 생성이 공유. */
export function buildPaperContext(paper: { pages: string[] | null; fullText: string | null }): string {
  // some(p => p.trim()): 스캔본 PDF는 pages가 ["","",...]로 오므로 length 체크만으로는 부족
  const text = paper.pages?.some((p) => p.trim())
    ? paper.pages.map((p, i) => `[p.${i + 1}]\n${p}`).join("\n\n")
    : (paper.fullText ?? "");
  return text.length > MAX_CONTEXT_CHARS
    ? `${text.slice(0, MAX_CONTEXT_CHARS)}\n\n[... 이하 생략 ...]`
    : text;
}
