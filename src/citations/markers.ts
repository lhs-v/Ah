import { normalizeFingerprint, splitSentencesWithPos, sectionAt, sectionMarkAt, sectionFromSentencePrefix, type SectionMap, type Section } from "./structure";

export type Mention = { sentence: string; section: Section; ord: number };

/** 번호식 References에서 지문이 든 항목의 번호. 브래킷 [n]과 마침표 n. 둘 다 지원.
 * 항목 경계 = 다음 번호 토큰 직전까지. 못 찾으면 null(저자-연도식이거나 세그먼트 실패). */
export function findNumericRefNumber(refsText: string, titleFp: string): number | null {
  const bracketTokens = [...refsText.matchAll(/\[(\d{1,3})\]/g)];
  // [I-2] 수정 1: 브래킷 우선 — 브래킷 토큰이 2개 이상이면 마침표식 무시
  const tokens =
    bracketTokens.length >= 2
      ? bracketTokens
      : [...refsText.matchAll(/\[(\d{1,3})\]|(?:^|\s)(\d{1,3})\.\s+(?=[A-Z])/g)];
  if (tokens.length < 2) return null; // 번호식이 아니라고 판단
  const ABR_BEFORE = /(vol|no|pp)\.?\s*$/i;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    // [I-2] 수정 2: 약어 선행 차단 — 마침표식 토큰의 직전 6자가 vol/no/pp 이면 제외
    if (!tok[1] /* 마침표식 */ && ABR_BEFORE.test(refsText.slice(Math.max(0, tok.index! - 6), tok.index!))) {
      continue;
    }
    const n = parseInt(tok[1] ?? tok[2], 10);
    const start = tok.index!;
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

/** 마커가 등장하는 문장 수집. 범위 마커([10–14])는 정규식이 못 잡으므로 여기서 확장 검사한다.
 * 섹션은 SectionMap + 문장 선두 인라인 헤딩 추적으로 판정(구조 판정은 structure 층 위임). */
export function collectMentions(bodyText: string, map: SectionMap, marker: RegExp): Mention[] {
  const out: Mention[] = [];
  let ord = 0;
  let inline: { section: Section; at: number } | null = null; // 문장 선두 헤딩 래치(위치 동반)
  for (const { sentence, start } of splitSentencesWithPos(bodyText)) {
    const head = sectionFromSentencePrefix(sentence.trimStart());
    if (head) inline = { section: head, at: start };
    if (marker.test(sentence) || rangeHit(sentence, marker)) {
      const mark = sectionMarkAt(map, start);
      // 최신 정보 우선: 지도 앵커가 인라인 래치보다 문서상 뒤면 지도가 이긴다(고착 방지)
      const section = inline && inline.at >= mark.start ? inline.section : mark.section;
      out.push({ sentence: sentence.trim(), section, ord: ord++ });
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
