/** 위키 슬러그: 소문자, 공백→대시, 한글/영숫자/대시만 유지, 대시 접기 */
export function slugify(raw: string): string {
  return raw
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/[\s/:]+/g, "-")
    .replace(/[^\p{L}\p{N}-]/gu, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/** 마크다운에서 [[링크]]를 순서 보존·중복 제거한 slug 배열로 뽑는다 */
export function parseWikiLinks(markdown: string): string[] {
  const out: string[] = [];
  for (const m of markdown.matchAll(/\[\[([^\]]+)\]\]/g)) {
    const slug = slugify(m[1]);
    if (slug && !out.includes(slug)) out.push(slug);
  }
  return out;
}
