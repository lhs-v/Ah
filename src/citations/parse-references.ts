// PDF 서지 파서(결정론) — S2 공백 논문 폴백. 이미 격리된 서지 텍스트를 항목 분해해 ReferenceItem[] 산출.
// structure.locateReferences로 서지 위치를 재사용(새 헤딩 탐지 금지). ReferenceItem 형태 공유(semantic-scholar).
//
// 실 데이터 조사(2026-07-24, Youtu-LLM 93a67c0a…·Mamba 9f0ef33d…) 기반 — 두 논문 모두 [N] 번호식이며
// unpdf 추출물 특유의 잡음(줄 중간 하이픈 접합·페이지 헤더/쪽번호가 항목 사이에 낌)이 확인됨.
// citedS2Id·citedAuthors·citedCitationCount·citedOpenAccessPdfUrl은 PDF만으로 알 수 없어 null/[] 고정 —
// 코퍼스 매칭(§2.1 지문 대조)이나 재수확(source='pdf'→S2 나중 채움)이 후속 트랙에서 보강한다.
import { locateReferences } from "./structure";
import { dehyphenate } from "./text-normalize";
import type { ReferenceItem } from "@/ingest/semantic-scholar";

const ARXIV = /(?:arxiv[:\s]*)?\b(\d{4}\.\d{4,5})(?:v\d+)?\b/i;
const DOI = /\b(10\.\d{4,}\/[^\s,;)]+)/;
const YEAR = /\b((?:19|20)\d{2})\b/g;

// 번호식 항목 마커. 서지 격리 이후 텍스트에서만 쓰이므로 본문 내 대괄호 각주 오염 위험은 낮지만,
// 그래도 단조증가(strictly increasing) 필터로 페이지 헤더의 우연한 "[N]"·부록 재번호를 배제한다.
const ENTRY_MARKER = /\[\s*(\d+)\s*\]/g;

/** fullText(전체)에서 서지 섹션을 격리하고 항목으로 분해해 참고문헌 산출. 못 찾으면 []. */
export function parseBibliography(fullText: string): ReferenceItem[] {
  const at = locateReferences(fullText);
  if (at == null) return [];
  const body = fullText.slice(at);
  const entries = splitEntries(body); // [N] 우선, 없으면 휴리스틱
  const out: ReferenceItem[] = [];
  for (const raw of entries) {
    // arXiv ID가 줄바꿈으로 쪼개진 경우(하이픈 없이 "2506.\n07982"류) 접합 — 공백접기 전에 처리해야
    // "2506. 07982"로 뭉개지지 않는다. 줄 중간 하이픈 접합("Ce-\nline" → "Celine")은 D-1 단일 모듈
    // (@/citations/text-normalize의 dehyphenate)에 위임 — 세 소비처(parse-references·verify-anchors·
    // anchor-layer)가 같은 하이픈 규칙을 각자 재구현하지 않는다.
    const joined = dehyphenate(raw.replace(/(\d{4}\.)\r?\n(\d{4,5}\b)/g, "$1$2"));
    const text = joined.replace(/\s+/g, " ").trim(); // 줄바꿈·중복 공백 접기
    if (text.length < 10) continue;
    const arxiv = ARXIV.exec(text)?.[1] ?? null;
    const doi = DOI.exec(text)?.[1] ?? null;
    out.push({
      citedS2Id: null,
      citedArxivId: arxiv,
      intents: [],
      isInfluential: false,
      citedTitle: extractTitle(text), // 최선 추출(저자·연도·venue 사이) — 실패 시 정제 텍스트 앞부분
      citedYear: extractYear(text),
      citedAuthors: [],
      citedCitationCount: null,
      citedOpenAccessPdfUrl: null,
      citedDoi: doi,
    });
  }
  return out;
}

/** 연도: 마지막(가장 뒤쪽) 매치를 채택 — 항목 앞쪽의 볼륨·페이지 숫자가 우연히 19xx/20xx 꼴이어도
 * 출판연도는 관례상 항목 끝(venue, YEAR.)에 오므로 마지막 매치가 더 신뢰도 높다. */
function extractYear(text: string): number | null {
  let last: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  YEAR.lastIndex = 0;
  while ((m = YEAR.exec(text))) last = m;
  return last ? Number(last[1]) : null;
}

/** [N] 우선 분해 — 없으면 연도/줄 경계 휴리스틱(저자-연도식 대비, 실 데이터 미확인·최선 폴백). */
function splitEntries(body: string): string[] {
  const matches: { index: number; num: number; length: number }[] = [];
  let m: RegExpExecArray | null;
  ENTRY_MARKER.lastIndex = 0;
  while ((m = ENTRY_MARKER.exec(body))) {
    matches.push({ index: m.index, num: Number(m[1]), length: m[0].length });
  }
  const accepted: typeof matches = [];
  let lastNum = 0;
  for (const cur of matches) {
    if (cur.num > lastNum) {
      accepted.push(cur);
      lastNum = cur.num;
    }
  }
  if (accepted.length >= 3) {
    const out: string[] = [];
    for (let i = 0; i < accepted.length; i++) {
      const start = accepted[i].index + accepted[i].length;
      const end = i + 1 < accepted.length ? accepted[i + 1].index : lastEntryEnd(body, start);
      out.push(body.slice(start, end));
    }
    return out;
  }
  return splitByParagraphHeuristic(body);
}

// 진짜 서지 항목(저자·제목·venue·연도)은 실측상 이 길이를 넘지 않음 — 마지막 항목의 부록 유입을
// 막는 안전판(빈 줄 경계를 못 찾았을 때의 하드 캡).
const MAX_ENTRY_CHARS = 1000;

/** 마지막 항목만 다음 [N] 마커가 없어 body 끝까지 무한정 잡힌다 — References 바로 뒤에 Appendix가
 * 오면 수만 자 분량이 마지막 항목에 섞여 제목·연도 추출이 오염된다(실측: Youtu·Mamba 둘 다 재현,
 * "...(2022).\n23\n\nA Discussion..."처럼 쪽번호+빈 줄 뒤에 부록이 시작). 페이지 경계 잡음(쪽번호)이
 * 항목 사이에서와 마찬가지로 빈 줄로 갈리므로, 그 첫 빈 줄을 경계로 우선 채택 — 못 찾으면 하드 캡. */
function lastEntryEnd(body: string, start: number): number {
  const windowEnd = Math.min(body.length, start + MAX_ENTRY_CHARS);
  const tail = body.slice(start, windowEnd);
  const blanks = [...tail.matchAll(/\n[ \t]*\n/g)];
  const boundary = blanks.find((m) => (m.index ?? 0) > 20);
  return boundary ? start + boundary.index! : windowEnd;
}

/** 번호 없는 저자-연도식 폴백 — 빈 줄 경계로 단락 분해. 실 데이터로 검증되지 않은 최선 휴리스틱
 * (Youtu·Mamba 둘 다 번호식이라 이 경로는 미검증 — S2 공백 나머지 논문 조사 시 보정 대상). */
function splitByParagraphHeuristic(body: string): string[] {
  return body
    .split(/\n\s*\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 10);
}

const QUOTE = /[“‘]([^“”‘’]{4,300})[”’]|"([^"]{4,300})"/;
// et al. 축약형 저자 나열 뒤에 제목이 옴(아카이브 계열 논문에 흔함).
const ET_AL = /\bet al\.\s+/i;
// 서지 특유의 문장 경계: 마침표+공백이되, 저자 이니셜("Z.")·흔한 서지 약어(et al 등) 뒤는 경계가 아님.
const MID_INITIAL = /\b[A-Z]\.$/;
const BIB_ABBREV =
  /\b(et al|e\.g|i\.e|cf|vs|pp|vol|no|fig|eq|sec|ed|eds|proc|conf|adv|ch|pt|cat|dept|univ|natl|intl|assoc|inc|corp|jr|sr|st|mt|dr|mr|mrs|ms|prof)\.$/i;

/** 최선 제목 추출: ① 인용부호 안(따옴표식 venue 표기) ② et al. 뒤 문장(아카이브식 저자나열) ③
 * 저자/제목/venue 3분할의 두 번째 문장. 전부 실패하면 정제된 앞부분(최대 200자)을 그대로 반환 —
 * 파싱 실패라도 citedTitle을 비우지 않는다(전량 표시가 목적, info_only로 노출). */
function extractTitle(text: string): string {
  const q = QUOTE.exec(text);
  if (q) return (q[1] ?? q[2]).trim();

  const etAl = ET_AL.exec(text);
  const rest = etAl ? text.slice(etAl.index + etAl[0].length) : text;
  const sentences = splitBibSentences(rest);
  if (sentences.length) {
    const idx = etAl ? 0 : sentences.length >= 2 ? 1 : 0;
    const cand = sentences[idx]?.replace(/\.$/, "").trim();
    if (cand && cand.length >= 4) return cand;
  }
  return text.slice(0, 200).trim();
}

/** 마침표+공백 경계로 분할하되, 저자 이니셜·서지 약어 뒤는 경계 취소(구조.ts splitSentencesWithPos와
 * 같은 발상 — 여기선 서지 특유 이니셜 패턴까지 추가로 관용). 완벽한 문장 분리가 아니라 제목 후보를
 * 골라내기 위한 국지적 휴리스틱. */
function splitBibSentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  const re = /\.(?=\s)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const idx = m.index;
    const before = text.slice(Math.max(0, idx - 20), idx + 1);
    if (MID_INITIAL.test(before) || BIB_ABBREV.test(before)) continue;
    const seg = text.slice(start, idx + 1).trim();
    if (seg) out.push(seg);
    start = idx + 1;
  }
  const tail = text.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}
