const S2_BASE = "https://api.semanticscholar.org/graph/v1";
const FIELDS = "title,abstract,venue,publicationDate,externalIds,authors.name,authors.affiliations";

export type PaperMeta = {
  s2Id: string;
  title: string;
  abstract: string | null;
  venue: string | null;
  publicationDate: string | null;
  arxivId: string | null;
  authors: { name: string; affiliation: string | null }[];
};

export function toPaperMeta(raw: any): PaperMeta | null {
  if (!raw?.paperId || !raw?.title) return null;
  return {
    s2Id: raw.paperId,
    title: raw.title,
    abstract: raw.abstract ?? null,
    venue: raw.venue || null,
    publicationDate: raw.publicationDate ?? null,
    arxivId: raw.externalIds?.ArXiv ?? null,
    authors: (raw.authors ?? [])
      .filter((a: any) => a?.name)
      .map((a: any) => ({
        name: a.name,
        affiliation: a.affiliations?.[0] ?? null,
      })),
  };
}

async function s2Get(path: string): Promise<any | null> {
  const res = await fetch(`${S2_BASE}${path}`);
  if (!res.ok) {
    if (res.status === 404) return null;
    throw new Error(`Semantic Scholar ${res.status}: ${await res.text()}`);
  }
  return res.json();
}

export async function s2ByArxivId(arxivId: string): Promise<PaperMeta | null> {
  const raw = await s2Get(`/paper/arXiv:${arxivId}?fields=${FIELDS}`);
  return raw ? toPaperMeta(raw) : null;
}

export async function s2MatchByTitle(title: string): Promise<PaperMeta | null> {
  const raw = await s2Get(`/paper/search/match?query=${encodeURIComponent(title)}&fields=${FIELDS}`);
  const first = raw?.data?.[0];
  return first ? toPaperMeta(first) : null;
}
