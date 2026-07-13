import { normalizeFingerprint, splitSentences, sectionAt, type SectionMap, type Section } from "./structure";

export type Mention = { sentence: string; section: Section; ord: number };

/** 번호식 References에서 지문이 든 항목의 번호. 브래킷 [n]과 마침표 n. 둘 다 지원.
 * 항목 경계 = 다음 번호 토큰 직전까지. 못 찾으면 null(저자-연도식이거나 세그먼트 실패). */
export function findNumericRefNumber(refsText: string, titleFp: string): number | null {
  const tokens = [...refsText.matchAll(/\[(\d{1,3})\]|(?:^|\s)(\d{1,3})\.\s+(?=[A-Z])/g)];
  if (tokens.length < 2) return null; // 번호식이 아니라고 판단
  for (let i = 0; i < tokens.length; i++) {
    const n = parseInt(tokens[i][1] ?? tokens[i][2], 10);
    const start = tokens[i].index!;
    const end = i + 1 < tokens.length ? tokens[i + 1].index! : refsText.length;
    if (normalizeFingerprint(refsText.slice(start, end)).includes(titleFp)) return n;
  }
  return null;
}

/** 본문 마커: [12]·[3, 12] 나열 매치. 자리수 경계로 121 오탐 방지. 범위([10–14])는 collectMentions가 확장 검사. */
export function numericMarkerRegex(n: number): RegExp {
  return new RegExp(`\\[[^\\]]*\\b${n}\\b[^\\]]*\\]`);
}

/** 저자-연도: (Surname et al., 2017[a]) · Surname et al. (2017[a]) · (Surname, 2017) 관용. */
export function authorYearRegex(surname: string, year: number, suffix = ""): RegExp {
  const s = surname.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const y = `${year}${suffix}`;
  return new RegExp(
    `(\\(${s}(?:\\s+et\\s+al\\.?,?|,)\\s*${y}(?![a-z0-9])\\)|${s}\\s+et\\s+al\\.?\\s*\\(${y}(?![a-z0-9])\\))`,
    "i",
  );
}

/** 문장 앞머리에서 섹션 헤딩을 검출 — buildSectionMap이 줄 시작만 보기 때문에 mid-line 헤딩(분절 후 문장 선두)을 보완. */
const INLINE_HEADINGS: [RegExp, Section][] = [
  [/^(\d+\.?\s*)?(introduction)\b/i, "intro"],
  [/^(\d+\.?\s*)?(related works?|background)\b/i, "related"],
  [/^(\d+\.?\s*)?(methods?|approach|model|architecture)\b/i, "method"],
  [/^(\d+\.?\s*)?(experiments?|results|evaluation)\b/i, "experiment"],
];

function sectionFromSentencePrefix(s: string): Section | null {
  for (const [re, sec] of INLINE_HEADINGS) {
    if (re.test(s)) return sec;
  }
  return null;
}

/** 마커가 등장하는 문장 수집. 범위 마커([10–14])는 정규식이 못 잡으므로 여기서 확장 검사한다.
 * 섹션은 SectionMap 우선 + 문장 선두 헤딩 인라인 추적으로 보완(PDF 추출물 mid-line 헤딩 대응). */
export function collectMentions(bodyText: string, map: SectionMap, marker: RegExp): Mention[] {
  const out: Mention[] = [];
  let pos = 0;
  let ord = 0;
  let currentSection: Section = sectionAt(map, 0);
  for (const sentence of splitSentences(bodyText)) {
    const at = bodyText.indexOf(sentence, pos);
    pos = at >= 0 ? at + sentence.length : pos;
    // 섹션 맵 갱신: 현재 위치의 맵 섹션 또는 문장 선두 헤딩 중 더 구체적인 것을 채택
    const mapSection = sectionAt(map, Math.max(0, at));
    const prefixSection = sectionFromSentencePrefix(sentence);
    currentSection = prefixSection ?? mapSection;
    if (marker.test(sentence) || rangeHit(sentence, marker)) {
      out.push({ sentence, section: currentSection, ord: ord++ });
    }
  }
  return out;
}

/** [10–14]·[10-14] 범위 안에 marker의 번호가 드는지 — marker 소스에서 번호를 복원해 검사 */
function rangeHit(sentence: string, marker: RegExp): boolean {
  const nMatch = marker.source.match(/\\b(\d+)\\b/);
  if (!nMatch) return false;
  const n = parseInt(nMatch[1], 10);
  for (const m of sentence.matchAll(/\[(\d{1,3})\s*[–-]\s*(\d{1,3})\]/g)) {
    const a = parseInt(m[1], 10), b = parseInt(m[2], 10);
    if (n >= Math.min(a, b) && n <= Math.max(a, b)) return true;
  }
  return false;
}
