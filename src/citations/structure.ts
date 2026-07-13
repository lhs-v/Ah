/** 본문 구조화 층 — 인용 파이프라인(§2)과 위키 2.0 개념 멘션(§6)이 공유하는 주춧돌.
 * 전부 순수 함수: fullText는 PDF 추출물이라 지저분함을 전제로 관용적으로 판정한다. */

export type Section = "intro" | "method" | "experiment" | "related" | "other";
export type SectionMap = { start: number; section: Section }[]; // start 오름차순

/** 마지막 References 헤딩의 직후 인덱스. 없으면 null.
 * 1차: 줄 시작 헤딩의 마지막 매치 — 본문 전방 언급·서지 내 후방 언급·부분열(cross-references)을 모두 배제.
 * 2차 폴백: 추출물이 줄 구조를 잃은 경우 문서 후반(50%~)의 첫 단어경계 매치를 헤딩으로 간주
 * (서지는 문서 끝에 살고, 후반의 첫 등장이 헤딩·그 뒤 등장은 서지 내 언급일 개연성). */
export function locateReferences(fullText: string): number | null {
  let last: RegExpMatchArray | null = null;
  for (const m of fullText.matchAll(/^[ \t]*references\b/gim)) last = m;
  if (last?.index != null) return last.index + last[0].length;
  const tailStart = Math.floor(fullText.length / 2);
  for (const m of fullText.matchAll(/(?<![\w-])references\b/gi)) {
    if (m.index != null && m.index >= tailStart) return m.index + m[0].length;
  }
  return null;
}

/** 제목 지문: 하이픈 줄바꿈 접합 → 소문자 → 유니코드 결합부호·비영숫자 제거 → 공백 제거.
 * 대조는 지문 부분열 포함으로 한다(2층 키, §2.1). */
export function normalizeFingerprint(s: string): string {
  return s
    .replace(/-\s+/g, "") // "Trans- former" → "Transformer"
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

const ABBREV = /\b(et al|e\.g|i\.e|cf|vs|fig|eq|sec|no|vol|pp)\.$/i;

export type SentenceSpan = { sentence: string; start: number };

/** 위치 동반 문장 분할 — sentence는 원문 verbatim 슬라이스(변형 없음 → 위치·원문 보존).
 * 약어(ABBREV) 뒤 경계는 병합. collectMentions가 indexOf 없이 섹션을 판정하는 기반. */
export function splitSentencesWithPos(text: string): SentenceSpan[] {
  // 경계 후보: [.?!] 뒤 공백. 약어로 끝나면 경계 취소(다음 조각과 병합).
  const out: SentenceSpan[] = [];
  let start = 0;
  for (const m of text.matchAll(/(?<=[.?!])\s+/g)) {
    const end = m.index!;
    const candidate = text.slice(start, end);
    if (ABBREV.test(candidate.trimEnd())) continue; // 약어 — 경계 취소
    if (candidate.trim()) out.push({ sentence: candidate, start });
    start = end + m[0].length;
  }
  const tail = text.slice(start);
  if (tail.trim()) out.push({ sentence: tail, start });
  return out;
}

/** 하위호환 래퍼 — 기존 소비자·테스트 무변경. verbatim 슬라이스라 조인 변형이 사라졌다
 * (약어 병합 문장은 이제 원문 그대로의 개행·공백을 유지한다). */
export function splitSentences(text: string): string[] {
  return splitSentencesWithPos(text).map((s) => s.sentence.trim());
}

/** 섹션 어휘의 단일 원천 — structure(줄 앵커)와 markers(문장 선두 인라인)가 여기서 파생한다.
 * 단어 추가는 반드시 여기서만(복제 표류 방지). */
export const SECTION_KEYWORD_PATTERNS: [Section, string][] = [
  ["intro", "introduction"],
  ["related", "related works?|background"],
  ["method", "methods?|approach|model|architecture"],
  ["experiment", "experiments?|results|evaluation"],
];

const SECTION_HEADINGS: [RegExp, Section][] = SECTION_KEYWORD_PATTERNS.map(
  ([section, kw]) => [new RegExp(`^\\s*(\\d+\\.?\\s*)?(${kw})\\b`, "im"), section],
);

/** 문장 선두 인라인 헤딩 판정 — 줄 구조를 잃은 추출물에서 "…exists. 3 Method We adopt…"류를 잡는다.
 * SECTION_KEYWORD_PATTERNS 단일 원천에서 파생(markers의 collectMentions가 위임 호출). */
const INLINE_HEADINGS: [RegExp, Section][] = SECTION_KEYWORD_PATTERNS.map(
  ([section, kw]) => [new RegExp(`^(\\d+\\.?\\s*)?(${kw})\\b`, "i"), section],
);
export function sectionFromSentencePrefix(sentence: string): Section | null {
  for (const [re, section] of INLINE_HEADINGS) if (re.test(sentence)) return section;
  return null;
}

/** 헤딩 위치를 모아 구간 지도를 만든다. 헤딩이 하나도 없으면 전체 other. */
export function buildSectionMap(fullText: string): SectionMap {
  const marks: SectionMap = [{ start: 0, section: "other" }];
  for (const [re, section] of SECTION_HEADINGS) {
    // 같은 헤딩이 여러 번(목차 등) 나올 수 있어 전역 탐색 — 각 등장을 구간 시작으로
    const g = new RegExp(re.source, "gim");
    for (const m of fullText.matchAll(g)) marks.push({ start: m.index!, section });
  }
  return marks.sort((a, b) => a.start - b.start);
}

/** pos를 지배하는 섹션 마크(위치 포함) — 인라인 래치와의 최신성 비교용(§2.3 collectMentions). */
export function sectionMarkAt(map: SectionMap, pos: number): { start: number; section: Section } {
  let cur = { start: 0, section: "other" as Section };
  for (const m of map) {
    if (m.start > pos) break;
    cur = m;
  }
  return cur;
}

export function sectionAt(map: SectionMap, pos: number): Section {
  return sectionMarkAt(map, pos).section;
}
