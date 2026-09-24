import { normalizeFingerprint } from "./structure";

export type CorpusPaperKey = {
  id: string;
  title: string;
  arxivId: string | null;
  firstAuthorSurname: string | null;
  year: number | null; // 출판 연도 (publicationDate 앞 4자리)
};
/** 3층 퍼지의 매칭 근거(07-18 경로 A 대조 UI) — 매처가 "왜 같은 논문이라 봤는지"를
 * 사람 판정 화면에 그대로 보여준다. 성·연도는 성립 조건(항상 참), 토큰 비율이 실질 정보. */
export type FuzzyEvidence = { surname: string; year: number; titleTokensHit: number; titleTokensTotal: number };
export type DetectResult =
  | { hit: false }
  /** at = 항목 안의 raw 위치(arXiv id·제목 지문 시작) — 항목 발췌·선두 저자 토큰의 앵커(2026-09-24). */
  | { hit: true; key: "arxiv" | "title"; certainty: "certain"; at?: number }
  /** 2026-09-24 마커 후속 ②: 짧은 제목(≤SHORT_TITLE_WORDS 단어)의 지문 단독 일치는 사람 확인(pending) — 다른 항목 제목의 부분 문자열로
   *  오매칭되던 실측("Segment Anything" ⊂ "Adapting segment anything model for …"). 같은 항목 창에 성+연도가 있으면 certain. */
  | { hit: true; key: "title"; certainty: "probable"; at: number }
  | { hit: true; key: "fuzzy"; certainty: "probable"; at: number; evidence: FuzzyEvidence };

export const SHORT_FP = 12; // 지문이 이보다 짧으면(예: "nerf") 단독 통과 금지 — 오탐 폭탄 방지(§2.1 실측 근거)
/** 이 단어 수 이하의 제목은 지문이 길어도(≥SHORT_FP) 단독으로 certain이 못 된다 — 두 단어 제목은 긴 제목의 부분열이기 쉽다. */
export const SHORT_TITLE_WORDS = 2;

function titleWordCount(title: string): number {
  return title.split(/[^A-Za-z0-9]+/).filter((w) => w !== "").length;
}

/**
 * 지문(normalizeFingerprint) 인덱스 → raw 인덱스 표. normalizeFingerprint와 **같은 걸음**으로 만든다("-\s+" 제거 · NFKD ·
 * 소문자 · [a-z0-9] 외 제거): 지문 i번째 글자가 raw의 어느 글자에서 왔는지. 합자(ﬁ→fi)처럼 한 글자가 여럿이 되면 같은
 * raw 위치를 되풀이한다. 빌더가 인용자당 1회 만들어 주입한다(detect 4번째 인자) — 없으면 detect가 필요할 때 스스로 만든다.
 */
export function fingerprintIndexMap(s: string): number[] {
  const map: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "-" && i + 1 < s.length && /\s/.test(s[i + 1])) {
      // "Trans- former" → 하이픈과 뒤따르는 공백을 통째로 버린다(normalizeFingerprint의 첫 치환과 동형)
      let j = i + 1;
      while (j < s.length && /\s/.test(s[j])) j++;
      i = j - 1;
      continue;
    }
    const kept = ch.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
    for (let k = 0; k < kept.length; k++) map.push(i);
  }
  return map;
}

const FUZZY_STEM = 4;    // OCR 중간 왜곡 관용 — 고정 접두사 비교(승인된 이탈). 초안 max(4, len-2)로
                         // 되돌리면 OCR 케이스("Attentlon")가 깨진다. 오탐면 확대는 성+연도 AND
                         // + probable(인간 큐)로 봉쇄됨.
const FUZZY_RATIO = 0.7; // 제목 토큰 다수결 임계

// 참고문헌 한 항목 ≈ 150~400자. 서지 항목 구조는 "성/저자 … 제목 … 출처, 연도" — 성이 항목 앞쪽,
// 제목은 성 뒤에 온다. 그래서 성 위치를 앵커로 앞은 좁게(150) 뒤는 넓게(400) 창을 잡아 국소 동시발생을 본다(§2.1).
const FUZZY_WINDOW_BEFORE = 150;
const FUZZY_WINDOW_AFTER = 400;

/** refsText(References 구역 전체)에서 코퍼스 논문 1편의 인용 여부를 판정한다.
 * 파싱이 아니라 탐지: 항목 경계를 몰라도 된다(§2.1).
 * 배치 소비자는 인용자당 1회 선계산해 주입(§2.8 빌더). */
export function detectCitation(paper: CorpusPaperKey, refsText: string, refsFp?: string, refsMap?: number[]): DetectResult {
  // 1층: arXiv ID — 문자열 동등성, 오탐 0. at = id 위치(항목 발췌·선두 저자 토큰 앵커).
  if (paper.arxivId) {
    const i = refsText.indexOf(paper.arxivId);
    if (i >= 0) return { hit: true, key: "arxiv", certainty: "certain", at: i };
  }

  const fp = normalizeFingerprint(paper.title);
  refsFp ??= normalizeFingerprint(refsText);

  // 2층: 제목 지문 부분열. 긴 제목(3단어+·지문 ≥ SHORT_FP)은 단독 certain. 짧은 지문(< SHORT_FP)은 같은 항목 창의 성+연도 동반
  // 필수(3중 일치는 사실상 확정이라 certain). 두 단어 이하 제목(2026-09-24 ②)은 지문이 길어도 성+연도 없으면 probable —
  // 긴 제목의 부분열로 오매칭되기 쉬워 사람이 항목 발췌를 보고 확정한다.
  const fpAt = fp.length > 0 ? refsFp.indexOf(fp) : -1;
  if (fpAt >= 0) {
    refsMap ??= fingerprintIndexMap(refsText);
    const firstAt = refsMap[fpAt] ?? 0;
    const shortTitle = titleWordCount(paper.title) <= SHORT_TITLE_WORDS;
    if (fp.length >= SHORT_FP && !shortTitle) return { hit: true, key: "title", certainty: "certain", at: firstAt };
    // 성·연도는 **같은 항목 창**에서 본다(전역 검사는 수백 항목 haystack — 3층과 같은 국소성). 짧은 지문은 서지 여러 곳에
    // 부분열로 나올 수 있어("nerf" ⊂ 다른 단어) 첫 자리가 아니라 **모든 자리**를 돌며 성+연도 동반 항목을 찾는다.
    for (let i = fpAt; i >= 0; i = refsFp.indexOf(fp, i + 1)) {
      const at = refsMap[i] ?? 0;
      const window = refsText.slice(Math.max(0, at - FUZZY_WINDOW_BEFORE), at + FUZZY_WINDOW_AFTER);
      const hasSurname = paper.firstAuthorSurname != null && surnameMatchPositions(window, paper.firstAuthorSurname).length > 0;
      const hasYear = paper.year != null && window.includes(String(paper.year)); // 연도 raw 대조(경계 없음)
      if (hasSurname && hasYear) return { hit: true, key: "title", certainty: "certain", at };
    }
    if (fp.length >= SHORT_FP) return { hit: true, key: "title", certainty: "probable", at: firstAt };
    return { hit: false };
  }

  // 3층: 퍼지 — 국소 동시발생. 성을 경계 있는 정규식으로 전 위치 탐색하고, 각 성 위치를 앵커로
  // 한 항목 크기의 창을 잡아 그 창 안에서만 (a) 연도 (b) 제목 토큰 다수 일치를 요구한다.
  // 전역 검사(수백 항목 haystack)가 아니라 같은 항목 내 동시발생을 봐야 오탐이 죽는다(§2.1).
  if (paper.firstAuthorSurname != null && paper.year != null) {
    const year = String(paper.year);
    for (const i of surnameMatchPositions(refsText, paper.firstAuthorSurname)) {
      const window = refsText.slice(Math.max(0, i - FUZZY_WINDOW_BEFORE), i + FUZZY_WINDOW_AFTER);
      if (!window.includes(year)) continue;
      const score = fuzzyTitleScore(paper.title, window);
      if (score.ok) {
        return {
          hit: true, key: "fuzzy", certainty: "probable", at: i,
          evidence: { surname: paper.firstAuthorSurname, year: paper.year, titleTokensHit: score.hits, titleTokensTotal: score.total },
        };
      }
    }
  }
  return { hit: false };
}

/** raw refsText에서 성이 단어 경계로 등장하는 모든 시작 인덱스.
 * 경계: 앞뒤가 알파벳이면 배제 — "li"⊂learning, "he"⊂the 류 부분문자열 폭탄 차단(§2.1 결함 2).
 * 입자 성("van der Maaten")의 내부 공백은 \s+로 관용(OCR 다중 공백·줄바꿈). 정규식 특수문자 이스케이프. */
function surnameMatchPositions(refsText: string, surname: string): number[] {
  const escaped = surname.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  if (!escaped) return [];
  const re = new RegExp(`(?<![A-Za-z])${escaped}(?![A-Za-z])`, "gi");
  const out: number[] = [];
  for (const m of refsText.matchAll(re)) out.push(m.index!);
  return out;
}

/** 창 안 제목 단어(4자+) 일치 점수 — 70%+ 다수결(ok)과 근거 수치(hits/total)를 함께 반환.
 * OCR 오염 관용: 4자 고정 접두사로 비교(어미·중간 왜곡 허용). 최종 판정은 사용자(§2.2). */
function fuzzyTitleScore(title: string, window: string): { ok: boolean; hits: number; total: number } {
  const words = title.toLowerCase().split(/\W+/).filter((w) => w.length >= 4);
  if (words.length === 0) return { ok: false, hits: 0, total: 0 };
  const hay = window.toLowerCase();
  // FUZZY_STEM 고정 접두사 — OCR 단어 중간 왜곡(Attentlon→atte 일치)에도 매치
  const hits = words.filter((w) => hay.includes(w.slice(0, FUZZY_STEM))).length;
  return { ok: hits / words.length >= FUZZY_RATIO, hits, total: words.length };
}
