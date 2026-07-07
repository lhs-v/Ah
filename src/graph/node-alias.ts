/**
 * 그래프 노드에 표시할 짧은 별칭을 제목에서 뽑는다.
 * 우선순위: 괄호 약어(≤12자) > 콜론 앞부분(≤22자) > 축약.
 */
export function nodeAlias(title: string): string {
  const t = (title ?? "").trim();
  if (!t || t === "(제목 미상)") return "(미상)";

  // (1) 괄호 약어: 마지막 괄호 안이 짧으면(≤12자) 별칭으로. 긴 부연설명은 제외.
  const paren = t.match(/\(([^)]{1,12})\)\s*$/);
  if (paren) return paren[1].trim();

  // (2) 콜론 앞부분(짧을 때만 — "A: B" 형태의 약어 제목)
  const colon = t.indexOf(":");
  if (colon > 0 && colon <= 22) return t.slice(0, colon).trim();

  // (3) 축약 (단어 경계 존중). 임계 이하 제목은 그대로 반환.
  // "Attention Is All You Need"(25자)는 그대로, 더 길면 축약.
  const WHOLE_MAX = 25;
  if (t.length <= WHOLE_MAX) return t;
  const cut = t.slice(0, 22);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 10 ? cut.slice(0, lastSpace) : cut) + "…";
}
