const ARXIV_RE = /arXiv:\s*(\d{4}\.\d{4,5})(v\d+)?/i;

export function findArxivId(firstPageText: string): string | null {
  const m = firstPageText.match(ARXIV_RE);
  return m ? m[1] : null;
}

export function guessTitle(firstPageText: string): string | null {
  const lines = firstPageText
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return null;
  let title = lines[0];
  if (title.length < 25 && lines.length > 1) {
    title = `${title} ${lines[1]}`;
  }
  return title;
}
