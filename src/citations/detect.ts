import { normalizeFingerprint } from "./structure";

export type CorpusPaperKey = {
  id: string;
  title: string;
  arxivId: string | null;
  firstAuthorSurname: string | null;
  year: number | null; // 출판 연도 (publicationDate 앞 4자리)
};
export type DetectResult =
  | { hit: false }
  | { hit: true; key: "arxiv" | "title" | "fuzzy"; certainty: "certain" | "probable" };

const SHORT_FP = 12; // 지문이 이보다 짧으면(예: "nerf") 단독 통과 금지 — 오탐 폭탄 방지(§2.1 실측 근거)

const FUZZY_STEM = 4;    // OCR 중간 왜곡 관용 — 고정 접두사 비교(승인된 이탈). 초안 max(4, len-2)로
                         // 되돌리면 OCR 케이스("Attentlon")가 깨진다. 오탐면 확대는 성+연도 AND
                         // + probable(인간 큐)로 봉쇄됨.
const FUZZY_RATIO = 0.7; // 제목 토큰 다수결 임계

/** refsText(References 구역 전체)에서 코퍼스 논문 1편의 인용 여부를 판정한다.
 * 파싱이 아니라 탐지: 항목 경계를 몰라도 된다(§2.1).
 * 배치 소비자는 인용자당 1회 선계산해 주입(§2.8 빌더). */
export function detectCitation(paper: CorpusPaperKey, refsText: string, refsFp?: string): DetectResult {
  // 1층: arXiv ID — 문자열 동등성, 오탐 0
  if (paper.arxivId && refsText.includes(paper.arxivId)) return { hit: true, key: "arxiv", certainty: "certain" };

  const fp = normalizeFingerprint(paper.title);
  refsFp ??= normalizeFingerprint(refsText);
  const surname = paper.firstAuthorSurname ? normalizeFingerprint(paper.firstAuthorSurname) : null;
  const hasSurname = !!surname && refsFp.includes(surname);
  const hasYear = paper.year != null && refsText.includes(String(paper.year)); // 연도는 raw 대조(경계 없음) — 단독으로는 아무 층도 통과 못해 실해 없음(의도적 느슨함)

  // 2층: 제목 지문 부분열 — 짧은 지문은 성+연도 동반 필수(3중 일치는 사실상 확정이라 certain 유지)
  if (fp.length > 0 && refsFp.includes(fp)) {
    if (fp.length >= SHORT_FP) return { hit: true, key: "title", certainty: "certain" };
    if (hasSurname && hasYear) return { hit: true, key: "title", certainty: "certain" };
    return { hit: false };
  }

  // 3층: 퍼지 — 제목 토큰 다수 일치 + 성 + 연도 전부 동반해야 probable(제안 큐행)
  if (hasSurname && hasYear && fuzzyTitleHit(paper.title, refsText)) {
    return { hit: true, key: "fuzzy", certainty: "probable" };
  }
  return { hit: false };
}

/** 제목 단어(4자+) 중 70% 이상이 근처에 등장하는지.
 * OCR 오염 관용: 4자 고정 접두사로 비교(어미·중간 왜곡 허용).
 * 최종 판정은 사용자(§2.2). */
function fuzzyTitleHit(title: string, refsText: string): boolean {
  const words = title.toLowerCase().split(/\W+/).filter((w) => w.length >= 4);
  if (words.length === 0) return false;
  const hay = refsText.toLowerCase();
  // FUZZY_STEM 고정 접두사 — OCR 단어 중간 왜곡(Attentlon→atte 일치)에도 매치
  const hits = words.filter((w) => hay.includes(w.slice(0, FUZZY_STEM))).length;
  return hits / words.length >= FUZZY_RATIO;
}
