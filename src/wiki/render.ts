import { slugify } from "./slug";

/** [[제목]] → [제목](/wiki/slug) — react-markdown에 넘기기 전 전처리 */
export function wikiLinksToMarkdown(content: string): string {
  return content.replace(/\[\[([^\]]+)\]\]/g, (_, title: string) => `[${title}](/wiki/${slugify(title)})`);
}
