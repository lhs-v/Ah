const ARXIV_RE = /arXiv:\s*(\d{4}\.\d{4,5})(v\d+)?/i;

export function findArxivId(firstPageText: string): string | null {
  const m = firstPageText.match(ARXIV_RE);
  return m ? m[1] : null;
}

export function guessTitle(firstPageText: string): string | null {
  const lines = firstPageText
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    // arXiv 스탬프 줄("arXiv:2312.11805v1 [cs.CL] 19 Dec 2023")은 제목이 아니다 — 세로 스탬프가
    // 추출기에 따라 본문 첫 줄로 올라온다. 종전엔 그 줄이 통째로 제목이 됐고, 폴백 사슬
    // (2026-09-20) 이후로는 그 문자열이 pdf_only 논문의 **영구 제목**이 된다(리뷰 라운드 1).
    .filter((l) => !ARXIV_RE.test(l));
  if (lines.length === 0) return null;
  let title = lines[0];
  if (title.length < 25 && lines.length > 1) {
    title = `${title} ${lines[1]}`;
  }
  return title;
}
