import { findArxivId, guessTitle } from "./firstpage";
import { s2ByArxivId, s2MatchByTitle, type PaperMeta } from "./semantic-scholar";

type Deps = {
  byId: (arxivId: string) => Promise<PaperMeta | null>;
  byTitle: (title: string) => Promise<PaperMeta | null>;
};

const defaultDeps: Deps = { byId: s2ByArxivId, byTitle: s2MatchByTitle };

/**
 * @param arxivHint 본문에서 arxivId를 못 뽑았을 때 쓸 수동 지정 arxivId(E-4 needs_review 재개).
 *   본문 우선 — 힌트는 본문 추출·제목 매칭이 둘 다 실패했을 때만 시도한다.
 */
export async function resolveMetadata(
  firstPageText: string,
  deps: Deps = defaultDeps,
  arxivHint?: string | null,
): Promise<PaperMeta | null> {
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
  // 폴백: 사용자가 수동 지정한 arxivId(본문 추출 실패 시 재개 경로).
  if (arxivHint && arxivHint.trim()) {
    const meta = await deps.byId(arxivHint.trim());
    if (meta) return meta;
  }
  return null;
}
