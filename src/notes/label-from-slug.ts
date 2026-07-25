// 승인으로 생성되는 개념의 표시명(name) 기본값 — slug를 사람이 읽는 형태로. 약어 대문자화(mla→MLA)는
// 오변환 위험이 커서 하지 않는다(of→OF 류). 정경 명칭 교정은 사용자 편집 소관(스펙 §9 후속 트랙).
const LOWER = new Set(["of", "the", "a", "an", "for", "and", "to", "in", "on", "with", "vs", "via", "from"]);

export function labelFromSlug(slug: string): string {
  const words = slug.split("-").filter(Boolean);
  return words
    .map((w, i) => (i > 0 && LOWER.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}
