/** 마커 패턴 라이브러리(§8 v2) — "무엇을 찾나"만 담당한다. "언제 무엇을 쓰나"는 mention-strategy 층.
 * v2(07-18 실측 §8): 대괄호 natbib(R1)·알파 라벨(R2)·그룹/접두/2저자(R3)·연도 접미사/목록(R4)·
 * 마침표식 일련성 검증(R5b)·혼합 범위(R6). 새 표기 스타일 추가는 반드시 이 파일의 패턴 + 전략층 후보 한 줄로. */
import { normalizeFingerprint, splitSentencesWithPos, sectionMarkAt, sectionFromSentencePrefix, type SectionMap, type Section } from "./structure";

export type Mention = { sentence: string; section: Section; ord: number };

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 서지 항목 지문 검사 창 — 실제 항목은 ~400자 내외. 마지막 토큰의 세그먼트가 문서 끝(부록 전체)까지
 * 늘어져 지문이 오귀속되던 누수 방지(07-18 리뷰 — 부록 열거 리스트가 일련성 검증을 통과하는 케이스). */
const ENTRY_WINDOW = 800;

/** 알파-키 서지 판정 최소 토큰 수 — 전략층(profileCiting)과 공유하는 단일 원천(드리프트 방지). */
export const ALPHA_BIB_MIN = 3;

/** 본문 숫자 브래킷 토큰(프로파일용) — "무엇을 찾나"의 단일 원천은 markers(층위 원칙).
 * 구분자에 물결·엠대시 포함(07-18 사용자 질문 — "[3~8]" 표기 논문 대비). */
export const NUMERIC_BODY_TOKEN_SOURCE = "\\[\\d{1,3}(?:\\s*[,;–—~-]\\s*\\d{1,3})*\\]";

/** 번호식 References에서 지문이 든 항목의 번호. 브래킷 [n]과 마침표 n. 둘 다 지원.
 * 항목 경계 = 다음 번호 토큰 직전까지. 못 찾으면 null(저자-연도식이거나 세그먼트 실패).
 * R5b: 마침표식 폴백은 서지 일련번호처럼 보여야 한다(시작≤3·연속 +1 60%+) —
 * 부록의 "Table 32."·"Figure 24."류 가짜 토큰이 번호식으로 오판되던 실측(TÜLU 3) 방어. */
export function findNumericRefNumber(refsText: string, titleFp: string): number | null {
  const bracketTokens = [...refsText.matchAll(/\[(\d{1,3})\]/g)];
  let tokens: RegExpMatchArray[];
  if (bracketTokens.length >= 2) {
    // [I-2] 브래킷 우선 — 브래킷 토큰이 2개 이상이면 마침표식 무시
    tokens = bracketTokens;
  } else {
    const ABR_BEFORE = /(vol|no|pp)\.?\s*$/i;
    // [I-2] 약어 선행 차단 — 마침표식 토큰의 직전 6자가 vol/no/pp 이면 제외(경계로도 안 쓴다 — 항목 중간 토큰)
    tokens = [...refsText.matchAll(/\[(\d{1,3})\]|(?:^|\s)(\d{1,3})\.\s+(?=[A-Z])/g)].filter(
      (tok) => tok[1] || !ABR_BEFORE.test(refsText.slice(Math.max(0, tok.index! - 6), tok.index!)),
    );
    const vals = tokens.filter((t) => t[2]).map((t) => parseInt(t[2], 10));
    if (vals.length >= 2) {
      const inc = vals.slice(1).filter((v, i) => v === vals[i] + 1).length;
      if (vals[0] > 3 || inc < Math.ceil((vals.length - 1) * 0.6)) return null; // 일련성 없음 — 서지 아님
    }
  }
  if (tokens.length < 2) return null; // 번호식이 아니라고 판단
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const n = parseInt(tok[1] ?? tok[2], 10);
    const start = tok.index!;
    const end = Math.min(i + 1 < tokens.length ? tokens[i + 1].index! : refsText.length, start + ENTRY_WINDOW);
    if (normalizeFingerprint(refsText.slice(start, end)).includes(titleFp)) return n;
  }
  return null;
}

/** 본문 마커: [12]·[3, 12] 나열 매치. 자리수 경계로 121 오탐 방지. 범위는 collectMentions의 rangeHit가 확장 검사. */
export function numericMarkerRegex(n: number): RegExp {
  return new RegExp(`\\[[^\\]]*\\b${n}\\b[^\\]]*\\]`);
}

const NAME_PARTICLES = new Set(["and", "et", "al", "de", "van", "von", "der", "den", "la", "le", "da", "di", "del", "dos", "bin", "ibn"]);

/** 저자 이름만으로 된 조각인가 — 숫자·URL이 없고, 소문자로 시작하는 낱말이 이름 접속어·전치 성분(and·et al·van·de…)뿐이다.
 *  제목·학회명은 소문자 낱말("of"·"for"·"preprint")이나 숫자가 섞여 걸러진다. PDF 줄바꿈 하이픈("Chowd- hery")은 붙여서 본다. */
function namesOnly(seg: string): boolean {
  if (/\d|:\/\//.test(seg)) return false;
  for (const raw of seg.replace(/(\p{L})- (\p{L})/gu, "$1$2").split(/\s+/)) {
    const w = raw.replace(/[^\p{L}]/gu, "");
    if (w && /^\p{Ll}/u.test(w) && !NAME_PARTICLES.has(w)) return false;
  }
  return true;
}

/** from에서 뒤로, ". " 문장 경계를 하나씩 넘으며 [경계 뒤, to) 조각이 이름뿐인 동안 넓힌다 — 이름 목록이 시작하는 자리.
 *  이니셜("J. Smith")의 마침표도 경계로 세지만 조각이 계속 이름뿐이라 그냥 지나간다. floor보다 앞으로는 가지 않는다. */
function nameRunStart(text: string, from: number, to: number, floor: number): number {
  // 경계는 마침표 + 공백류 — 참고문헌 원문은 항목 사이가 줄바꿈이다(". "만 찾으면 실제 PDF 텍스트에서 경계를 하나도 못 찾는다).
  const bounds = [...text.slice(floor, from).matchAll(/\.\s+/g)].map((m) => floor + m.index! + m[0].length).filter((b) => b <= from);
  let start = from;
  for (let i = bounds.length - 1; i >= 0; i--) {
    if (!namesOnly(text.slice(bounds[i], to))) break;
    start = bounds[i];
  }
  return start;
}

/**
 * 연도-선행 서지("저자들. 2022. 제목. 학회." — ACL·EMNLP 양식)의 항목 발췌. 그 양식이 아니면 null.
 *
 * 왜 따로인가(2026-10-04 실측 — LLaMA 참고문헌의 Wang·Wei·…·Zhou 8인 항목): 종결 연도 경계 규칙은 "항목이 연도로 끝난다"를
 * 전제해, 저자가 많아 연도가 성에서 40자 넘게 떨어지면 저자 목록 바로 뒤 연도에서 잘랐다 — 발췌에 제목이 없어 LLM도 사람도
 * 대조할 수 없었다. 이 양식에서 "YYYY."는 항목의 끝이 아니라 머리(저자 뒤)다.
 *
 * 판별: 성 뒤 첫 "YYYY."가 마침표 바로 뒤에 오고(". 2022."), 성과 그 연도 사이가 이름뿐이다.
 * 시작 = 성을 품은 이름 목록의 시작(앞 항목의 제목·학회·URL 미혼입). 끝 = 다음 항목의 이름 목록 직전(다음 "YYYY."에서 거꾸로) —
 * 다음 연도가 멀거나 없으면 연도 뒤 300자.
 */
function yearFirstExcerpt(refsText: string, at: number): string | null {
  const years = [...refsText.slice(at, at + 1200).matchAll(/(?:19|20)\d{2}[a-z]?\.(?=\s|$)/g)];
  const first = years[0];
  if (first == null) return null;
  const s = at + first.index!;
  if (s - at > 500 || !/\.\s+$/.test(refsText.slice(Math.max(0, s - 3), s)) || !namesOnly(refsText.slice(at, s))) return null;
  const e = s + first[0].length;
  const lo = nameRunStart(refsText, at, at, Math.max(0, at - 300));
  let hi = Math.min(refsText.length, e + 300);
  const next = years[1];
  if (next != null) {
    const s2 = at + next.index!;
    if (s2 - e <= 600) {
      const cut = nameRunStart(refsText, s2, s2, e);
      hi = cut < s2 ? cut : Math.min(hi, s2); // 이름 목록을 못 찾으면(같은 항목 안의 연도일 수 있다) 그 연도 앞까지
    }
  }
  return refsText.slice(lo, Math.min(hi, lo + 700)).replace(/\s+/g, " ").trim();
}

/** 항목 경계 발췌(07-18 사용자 실측 — Youtu-LLM 카드에 [73]·[74]가 같이 보여 어느 항목인지
 * 헷갈림): 성 앵커(at)를 품은 "한 항목"만 자른다. 서지 형식 3종 전부 고려(사용자 07-18):
 *  ① 번호식 [74]·② 알파 라벨식 [VSP+17] — 직전 라벨 토큰(포함: 어느 항목인지 라벨이 보이게)부터
 *    다음 토큰 직전까지.
 *  ③ 저자-연도식 — 항목은 대개 종결 연도("…, 2023. ")로 끝난다: 직전 종결 연도 뒤에서 시작,
 *    앵커 뒤 첫 종결 연도(40자+ 거리 — 연도-선행 스타일의 조기 절단 방지)까지.
 *    연도-선행 양식("저자들. 2022. 제목. 학회." — ACL·EMNLP)은 yearFirstExcerpt가 먼저 받는다(연도가 항목의 머리다).
 *  어긋나면 비대칭 창(앞 100·뒤 300) 폴백 — 화면의 성 금색 강조가 형식 무관 안전망. */
export function entryExcerpt(refsText: string, at: number): string {
  // ①·② 라벨 토큰 경계 — 숫자·알파 라벨 공용 패턴
  let start: number | null = null;
  let end: number | null = null;
  for (const m of refsText.matchAll(/\[(?:\d{1,3}|[A-Z][A-Za-z]{0,3}\+?\d{2}[a-z]?)\]/g)) {
    const i = m.index!;
    if (i <= at) start = i;
    else {
      end = i;
      break;
    }
  }
  if (start != null && at - start <= 600) {
    // 앵커가 토큰과 비정상적으로 멀면(항목 크기 초과) 라벨식이 아니라고 보고 ③으로.
    const hi = end != null && end - at <= 700 ? end : at + 300;
    return refsText.slice(start, Math.min(hi, start + 700)).replace(/\s+/g, " ").trim();
  }
  // ③ 저자-연도식 — 종결 연도 경계. APA "(2023)."는 닫는 괄호가 껴 미매치(의도 — 연도-선행 스타일 보호).
  const head = yearFirstExcerpt(refsText, at);
  if (head != null) return head;
  let lo = Math.max(0, at - 100);
  let hi = at + 300;
  for (const m of refsText.matchAll(/(?:19|20)\d{2}[a-z]?\.(?=\s|$)/g)) {
    const s = m.index!;
    const e = s + m[0].length;
    if (s < at) {
      if (at - e <= 300 && e > lo) lo = e; // 직전 항목의 종결 연도 뒤에서 시작
    } else {
      if (s - at >= 40 && e - at <= 500) hi = e; // 40자+ — 연도-선행 표기(Wang, C. 2023. 제목…) 조기 절단 방지
      break;
    }
  }
  return refsText.slice(lo, Math.min(hi, lo + 700)).replace(/\s+/g, " ").trim();
}

/** 알파-키 서지 토큰(R2 — GPT-3류 "[VSP+17] Ashish Vaswani, …"). 전략층과 공유하는 단일 원천. */
export const ALPHA_TOKEN_SOURCE = "\\[([A-Z][A-Za-z]{0,3}\\+?\\d{2}[a-z]?)\\]";

/** 알파-키 서지에서 지문이 든 항목의 라벨(R2). 토큰 ALPHA_BIB_MIN 미만이면 알파-키 서지가 아니다
 * (우발 토큰 방어 — [WMT14]류 데이터셋 토큰의 잔여 위험은 지문 포함 검사+창 800이 억제). */
export function findAlphaRefLabel(refsText: string, titleFp: string): string | null {
  const tokens = [...refsText.matchAll(new RegExp(ALPHA_TOKEN_SOURCE, "g"))];
  if (tokens.length < ALPHA_BIB_MIN) return null;
  for (let i = 0; i < tokens.length; i++) {
    const start = tokens[i].index!;
    const end = Math.min(i + 1 < tokens.length ? tokens[i + 1].index! : refsText.length, start + ENTRY_WINDOW);
    if (normalizeFingerprint(refsText.slice(start, end)).includes(titleFp)) return tokens[i][1];
  }
  return null;
}

/** 본문 알파 라벨 마커 — 단독 [VSP+17]·그룹 [RNSS18, DCLT18, HR18] 모두. */
export function alphaMarkerRegex(label: string): RegExp {
  return new RegExp(`\\[[^\\]]*\\b${escRe(label)}\\b[^\\]]*\\]`);
}

/** 연도 원자(R4): 연도 목록("2018, 2019")·접미사(2023a / 2023a,b)를 관용한다.
 * 접미사는 인용자별 서지 순서라 우리 DB로 예단 불가 — 와일드카드(같은 성·연도 형제의 문장 공유는
 * 수용 — 배제 시 양쪽 다 0이 되는 손실이 더 큼. 플랜 §설계 2). */
function yearAtom(years: number[]): string {
  return `(?:\\d{4}[a-z]?,\\s*){0,4}(?:${years.join("|")})[a-z]?(?![a-z0-9])`;
}

/** 저자-연도 마커(v2 — R1·R3·R4). 반환 배열 중 하나라도 매치하면 멘션(전략층 합집합).
 * ① 괄호/대괄호 그룹 내부 — 연도 직후 닫힘을 강제하지 않는다(그룹 선두·중간 항목이 v1 전멸 원인).
 *    접두어("(e.g., …")·선행 그룹원("(A et al., 2019; …")을 창 160자로 허용, 여닫이 문자 제외로 중첩 진입 금지.
 * ② 서술형 — Surname et al. (2017)·Surname et al. [2019]·Smith and Lee (2020)·Kingma (2014).
 * 대소문자 구분(치명 수정 07-18 리뷰): i 플래그는 He·Young·Long류 성을 산문("which he (2016)")과
 * 충돌시킨다 — 인용 표기는 서지 그대로 대문자. 입자 성(van der Maaten)만 첫 글자 양성 허용. */
export function authorYearRegexes(surname: string, years: number[]): RegExp[] {
  const raw = surname.trim();
  const s =
    raw.includes(" ") && /^[a-z]/.test(raw)
      ? `[${raw[0].toUpperCase()}${raw[0]}]${escRe(raw.slice(1))}`
      : escRe(raw);
  const Y = yearAtom(years);
  const NAME = `${s}(?:\\s+et\\s+al\\.?,?|\\s+(?:and|&)\\s+[A-Z][\\w-]+,?|,)`;
  return [
    new RegExp(`[(\\[][^()\\[\\]]{0,160}?${NAME}\\s*${Y}`),
    new RegExp(`${s}(?:\\s+et\\s+al\\.?|\\s+(?:and|&)\\s+[A-Z][\\w-]+)?\\s*[(\\[]\\s*(?:${years.join("|")})[a-z]?(?![a-z0-9])`),
  ];
}

/** 마커(들)가 등장하는 문장 수집 — v2: 후보 집합의 합집합(문장당 1회). 범위 마커는 rangeHit가 확장 검사.
 * opts.maxRefNumber: 서지 최대 항목 번호 — 범위 상한이 이를 넘으면 인용 범위가 아니다
 * (07-18 사용자 제안: "[10–14]"인데 참고문헌이 8개뿐이면 페이지·연도 등 다른 범위).
 * 섹션은 SectionMap + 문장 선두 인라인 헤딩 추적으로 판정(구조 판정은 structure 층 위임). */
export function collectMentions(
  bodyText: string,
  map: SectionMap,
  markerOrMarkers: RegExp | RegExp[],
  opts?: { maxRefNumber?: number | null },
): Mention[] {
  const markers = Array.isArray(markerOrMarkers) ? markerOrMarkers : [markerOrMarkers];
  const maxRef = opts?.maxRefNumber ?? null;
  const out: Mention[] = [];
  let ord = 0;
  let inline: { section: Section; at: number } | null = null; // 문장 선두 헤딩 래치(위치 동반)
  for (const { sentence, start } of splitSentencesWithPos(bodyText)) {
    const head = sectionFromSentencePrefix(sentence.trimStart());
    if (head) inline = { section: head, at: start };
    if (markers.some((mk) => mk.test(sentence) || rangeHit(sentence, mk, maxRef))) {
      const mark = sectionMarkAt(map, start);
      // 최신 정보 우선: 지도 앵커가 인라인 래치보다 문서상 뒤면 지도가 이긴다(고착 방지)
      const section = inline && inline.at >= mark.start ? inline.section : mark.section;
      out.push({ sentence: sentence.trim(), section, ord: ord++ });
    }
  }
  return out;
}

/** 브래킷 그룹 내부의 범위 세그먼트에 marker의 번호가 드는지(R6 — [10–14]·[3, 5–8] 모두).
 * marker 소스에 리터럴 "\b숫자\b"가 있는 숫자 마커에만 반응(저자-연도·알파 소스에는 없음).
 * 07-18 리뷰 반영: 인용군 형태(숫자·콤마·세미콜론·대시·공백만)의 브래킷에서만 범위 해석 —
 * "[T5-11B]"·"[GPT-4-32k]" 모델명 오해석 방지. 피연산자는 완전한 수(전후 비숫자) —
 * "[2016-2023]" 연도 범위가 16–202로 쪼개지던 오탐 방지. */
function rangeHit(sentence: string, marker: RegExp, maxRefNumber: number | null = null): boolean {
  const nMatch = marker.source.match(/\\b(\d+)\\b/);
  if (!nMatch) return false;
  const n = parseInt(nMatch[1], 10);
  for (const g of sentence.matchAll(/\[[\d\s,;–—~-]+\]/g)) {
    for (const r of g[0].matchAll(/(?<!\d)(\d{1,3})\s*[–—~-]\s*(\d{1,3})(?!\d)/g)) {
      const a = parseInt(r[1], 10), b = parseInt(r[2], 10);
      // 서지 규모 게이트(07-18 사용자 제안): 범위 상한이 참고문헌 총수를 넘으면 인용 범위가 아니다.
      if (maxRefNumber != null && Math.max(a, b) > maxRefNumber) continue;
      if (n >= Math.min(a, b) && n <= Math.max(a, b)) return true;
    }
  }
  return false;
}
