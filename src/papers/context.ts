export const MAX_CONTEXT_CHARS = 60_000; // 본문 문맥 상한(문자). 구 Ollama num_ctx=32768과 짝이던 값(Ollama 텍스트 생성은 2026-09-24 은퇴) — 현행 claude/codex CLI 창에는 여유가 있지만 프롬프트 크기·지연을 묶는 상한으로 유지

/**
 * 논문 본문을 LLM 프롬프트용 문맥으로 조립한다. QA(ask)와 위키 생성이 공유.
 * maxChars: 프롬프트에 본문 외 블록(인용 컨텍스트 등)이 붙는 호출자는
 * 전체 예산에서 그만큼을 뺀 값을 넘겨야 한다 — 아니면 프롬프트 전체가 이 상한을 넘는다.
 */
export function buildPaperContext(
  paper: { pages: string[] | null; fullText: string | null },
  maxChars: number = MAX_CONTEXT_CHARS,
): string {
  // some(p => p.trim()): 스캔본 PDF는 pages가 ["","",...]로 오므로 length 체크만으로는 부족
  const text = paper.pages?.some((p) => p.trim())
    ? paper.pages.map((p, i) => `[p.${i + 1}]\n${p}`).join("\n\n")
    : (paper.fullText ?? "");
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n\n[... 이하 생략 ...]` : text;
}
