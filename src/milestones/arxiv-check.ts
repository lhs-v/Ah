export type ArxivMeta = { title: string; year: number };

/** arXiv export API로 ID 실재와 제목을 확인한다. 미존재·오류·파싱 실패는 null (환각 ID 차단, 스펙 §4.3). */
export async function fetchArxivMeta(arxivId: string): Promise<ArxivMeta | null> {
  const res = await fetch(`http://export.arxiv.org/api/query?id_list=${arxivId}&max_results=1`, {
    headers: { "user-agent": "paper-wiki/1.0 (personal research tool)" },
  });
  if (!res.ok) return null;
  const xml = await res.text();
  const entry = xml.match(/<entry>([\s\S]*?)<\/entry>/)?.[1];
  if (!entry) return null; // 실존하지 않는 ID는 entry 없음
  const title = entry.match(/<title>([\s\S]*?)<\/title>/)?.[1]?.replace(/\s+/g, " ").trim();
  const published = entry.match(/<published>(\d{4})/)?.[1];
  if (!title || !published || title.toLowerCase() === "error") return null;
  return { title, year: Number(published) };
}

/** LLM이 말한 제목과 arXiv 실제 제목의 느슨한 대조 — 정규화 후 한쪽이 다른 쪽을 포함하면 통과. */
export function titleRoughlyMatches(a: string, b: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
  const na = norm(a);
  const nb = norm(b);
  return na.includes(nb) || nb.includes(na);
}
