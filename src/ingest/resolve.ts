import { findArxivId, guessTitle } from "./firstpage";
import { s2ByArxivId, s2MatchByTitle, type PaperMeta } from "./semantic-scholar";

type Deps = {
  byId: (arxivId: string) => Promise<PaperMeta | null>;
  byTitle: (title: string) => Promise<PaperMeta | null>;
};

const defaultDeps: Deps = { byId: s2ByArxivId, byTitle: s2MatchByTitle };

export async function resolveMetadata(firstPageText: string, deps: Deps = defaultDeps): Promise<PaperMeta | null> {
  const arxivId = findArxivId(firstPageText);
  if (arxivId) {
    const meta = await deps.byId(arxivId);
    if (meta) return meta;
  }
  const title = guessTitle(firstPageText);
  if (title) {
    const meta = await deps.byTitle(title);
    if (meta) return meta;
  }
  return null;
}
