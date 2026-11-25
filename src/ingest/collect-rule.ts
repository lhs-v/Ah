/**
 * 수집 입구의 규칙 한 벌(2026-11-25 — arXiv에 없는 논문도 서재로) — **순수, import 0**. 서버(collectPaper · 인입 fetch_pdf)와 [+ 수집] 버튼(클라 —
 * 글자와 갈래)이 같은 규칙을 읽는다: 버튼이 "들일 수 있다"고 말한 것을 입구가 거절하거나, 입구가 서지만 들일 것을 버튼이 "PDF를 받는다"고 말하지 않게.
 */

/** 수집 후보의 열쇠 — 화면마다 가진 칸이 조금씩 달라 전부 선택이다(참고문헌은 DOI가 없을 수 있다 · 지도 스텁은 arXiv ID뿐). */
export type CollectKey = {
  arxivId?: string | null; s2Id?: string | null; doi?: string | null; openAccessPdfUrl?: string | null;
};

/**
 * 들일 수 있나 — 신원(arXiv ID · Semantic Scholar id · DOI) 또는 받을 공개 PDF 주소가 하나라도 있다. 서지는 metadata 단계가 그 신원으로 S2에 묻는다
 * (제목 검색을 타지 않는다 — 사람에게 "이 서지가 이 PDF의 논문인가?"를 묻지 않게). 제목만 있는 후보는 들이지 않는다.
 * arXiv도 공개 PDF도 없으면 **서지만 있는 논문**으로 들어온다(src/papers/no-pdf.ts) — 그래서 PDF가 없다는 것은 더는 거절 사유가 아니다.
 */
export function canCollect(r: CollectKey): boolean {
  return !!(r.arxivId || r.s2Id || r.doi || r.openAccessPdfUrl);
}

/** 본문을 받을 곳 — arXiv(정본, 공개 PDF 주소가 있어도 arXiv) → 공개 PDF 주소 → 없음(받아 볼 것이 없다 — 서지만 있는 논문). 인입 fetch_pdf와 수집 입구가 이 순서 하나를 쓴다. */
export function pdfSourceOf(r: { arxivId?: string | null; openAccessPdfUrl?: string | null }): "arxiv" | "url" | null {
  if (r.arxivId) return "arxiv";
  if (r.openAccessPdfUrl) return "url";
  return null;
}
