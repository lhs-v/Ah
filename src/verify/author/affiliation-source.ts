/**
 * 저자 현 소속의 **출처**(2026-11-16 사용자 승인 "추천대로 해줘" — 저자 스펙 §16) — 검증기 답의 소속은 이름 하나가 아니라
 * { name, url, quote, asOf }다. 이 모듈은 그 꼴의 규칙과 "그 페이지에 그 문장이 정말 있나" 확인을 한 벌로 둔다:
 *   - 읽기(readAffiliationProposal — 파서 parse.ts가 답을 읽을 때): 꼴만 맞춘다(trim·공백 고르기 · 주소는 공개 http(s)만 · asOf 정규화).
 *     규칙에 걸려도 버리지 않는다(2026-11-24 — 저자 스펙 §16.2): 검증기가 찾은 페이지·문장이 원장과 인박스 카드에 남아 사람이 한 번에 확인할 수 있게.
 *   - 규칙(affiliationRuleProblem — 검증기 apply와 인박스 "출처 넣기" API가 같은 함수): 이름 있음·≤ AFFILIATION_NAME_MAX자 · url은 https 공개 주소
 *     (S2 프로필 제외) · 문장 있음·≤ AFFILIATION_QUOTE_MAX자 · 문장에 기관 이름이 있다(quoteNamesAffiliation — 그 기관의 다른 이름도 된다: 호출자가
 *     src/institutions/other-names.ts로 읽어 넘긴다 · 2026-11-24 "SSI" = Safe Superintelligence Inc.) · 문장에 이름 말고 사람과 소속을 잇는 말이 있다
 *     (quoteHasContext — 이름만인 인용은 그 이름이 페이지 어디에 있든 맞는다). 걸리면 첫 문제(AffiliationProblem)를 돌려주고, 검증기 쪽 사람 말은
 *     AFFILIATION_PROBLEM_REASON · API 쪽 입력 안내는 그 API가 같은 코드로 고른다.
 *   - 페이지 확인(checkAffiliationSource — 검증기 apply(데몬)와 인박스 API(웹)가 적기 전에): 그 url을 받아(fetchPageText — src/verify/http-check.ts의
 *     관문·타임아웃·UA) quote가 페이지 글에 있는지 본다. 기관 이름 자리는 그 기관의 다른 이름까지 찾는다.
 * 비교는 **글자·숫자 낱말**로 한다(matchTokens — NFKC·소문자·구두점·공백 무시): HTML 공백·줄바꿈·문자 참조·따옴표 모양이 달라도 같은 문장이고,
 * 이어 붙인 낱말 열로 맞춰 "DeepMind"·"Deep Mind"·"Character.AI"가 같은 이름이되 낱말 경계는 지킨다("MIT"는 "submitted" 안에 없다).
 * 한중일 글자(띄어 쓰지 않거나 조사가 붙는다)는 낱말로 못 가르므로 글자·숫자만 이은 문자열의 포함으로 본다.
 * 페이지 확인은 둘 중 하나면 통과: 인용 전체가 페이지에 이어서 있다(exact) · 또는 페이지의 기관 이름 자리 앞뒤로 인용 길이만큼의 창 안에
 * 인용 낱말의 WINDOW_COVERAGE 이상이 있다(window — 검색 요약에서 옮기며 낱말 한둘이 달라진 인용).
 * 사유 문구는 사람 말이다(인박스 카드·원장 evidence에 그대로 선다 — 내부 용어 금지).
 */
import { isPublicHttpUrl, type PageText } from "@/verify/http-check";

/** 검증기 답·사람 입력의 현 소속 한 벌. asOf = 그 페이지가 그 소속에 대해 밝힌 날짜(또는 페이지 자체의 날짜) — YYYY-MM-DD·YYYY-MM·YYYY, 모르면 null.
 *  검증기 답은 규칙을 보기 전 꼴 그대로일 수 있다(readAffiliationProposal — 없는 칸은 "") — 출처로 적는 것은 규칙과 페이지 확인을 지난 것뿐이다. */
export type AffiliationProposal = { name: string; url: string; quote: string; asOf: string | null };

/** 페이지 확인 결과. fetchedAt = 받은 시각(ISO). ok면 finalUrl(리다이렉트 뒤)·어떻게 맞았나. */
export type AffiliationSourceCheck =
  | { ok: true; match: "exact" | "window"; finalUrl: string; fetchedAt: string }
  | { ok: false; reason: string; fetchedAt: string };

/** 페이지를 받는 의존(실전 = http-check fetchPageText · 테스트 = 가짜 — 실 네트워크 0). 던지지 않는 계약이지만 던져도 실패로 착지한다. */
export type FetchPage = (url: string) => Promise<PageText>;

/** 이름·인용 길이 상한 — 넘으면 페이지 덤프로 본다(규칙 — 검증기·API 공용). */
export const AFFILIATION_NAME_MAX = 200;
export const AFFILIATION_QUOTE_MAX = 1000;
/** window 통과 문턱 — 인용 낱말(중복 제외) 중 이만큼이 기관 이름 자리 앞뒤 창에 있어야 한다. */
export const WINDOW_COVERAGE = 0.8;

/** 사유 문구(사람 말 — 카드·원장에 그대로). */
export const QUOTE_NOT_ON_PAGE = "페이지에서 그 문장을 찾지 못함";
export const NAME_NOT_ON_PAGE = "페이지에 그 문장도 기관 이름도 없음";
export const NO_SOURCED_AFFILIATION = "출처가 있는 지금 소속을 찾지 못함";

/** 규칙의 첫 문제(검사 순서 그대로) — 검증기는 사유 문구로, API는 입력 안내로 옮긴다. */
export type AffiliationProblem =
  | "no_name" | "name_too_long" | "no_url" | "bad_url" | "no_quote" | "quote_too_long" | "quote_lacks_name" | "quote_lacks_context";

/** 검증기 답이 규칙에 걸린 까닭(사람 말 — 인박스 카드 "확인하지 못한 까닭"·원장 awaiting.reason에 그대로). */
export const AFFILIATION_PROBLEM_REASON: Readonly<Record<AffiliationProblem, string>> = {
  no_name: "검증기가 기관 이름을 내지 않음",
  name_too_long: `검증기가 낸 기관 이름이 너무 김(${AFFILIATION_NAME_MAX}자 넘음)`,
  no_url: "검증기가 출처 주소를 내지 않음",
  bad_url: "검증기가 낸 주소는 출처가 될 수 없음(https 공개 주소가 아니거나 Semantic Scholar 프로필)",
  no_quote: "검증기가 그 페이지의 문장을 내지 않음",
  quote_too_long: `검증기가 낸 문장이 너무 김(${AFFILIATION_QUOTE_MAX.toLocaleString("en-US")}자 넘음)`,
  quote_lacks_name: "검증기가 낸 문장에 기관 이름이 없음",
  quote_lacks_context: "검증기가 낸 문장이 기관 이름뿐 — 그 사람이 그곳에 있다는 말이 없음",
};

/** 출처가 아닌 곳 — S2 저자 프로필(저자가 적은 날짜 없는 값 — 기관 스펙 §14). */
const NOT_A_SOURCE_HOSTS = ["semanticscholar.org"];

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** 비교 낱말 — 글자·숫자 덩어리(NFKC·소문자). */
export function matchTokens(s: string): string[] {
  return s.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}
const joined = (s: string): string => matchTokens(s).join("");

/** hay 안에서 needle을 이어 붙인 것과 같은 낱말 자리들([시작, 끝] — 끝 포함). 낱말 경계에서만 시작·끝난다. */
function tokenRuns(hay: readonly string[], needle: readonly string[]): [number, number][] {
  const target = needle.join("");
  if (target === "") return [];
  const out: [number, number][] = [];
  for (let i = 0; i < hay.length; i++) {
    if (!target.startsWith(hay[i])) continue;
    let acc = "";
    for (let j = i; j < hay.length; j++) {
      acc += hay[j];
      if (acc === target) { out.push([i, j]); break; }
      if (acc.length >= target.length || !target.startsWith(acc)) break;
    }
  }
  return out;
}

/** 글 안에 그 이름이 있나 — 낱말 열(대소문자·공백·구두점 무시, 낱말 경계 지킴) · 한중일 이름은 글자 이음 포함. */
export function textNamesAffiliation(text: string, name: string): boolean {
  const n = matchTokens(name);
  if (n.length === 0) return false;
  if (tokenRuns(matchTokens(text), n).length > 0) return true;
  return CJK.test(name) && joined(text).includes(n.join(""));
}

/** 그 기관의 이름들(제안 이름 먼저 · 다른 이름 — 빈 값·같은 낱말 열은 하나로). */
function namesOf(name: string, otherNames: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of [name, ...otherNames]) {
    const k = joined(n);
    if (k === "" || seen.has(k)) continue;
    seen.add(k);
    out.push(n);
  }
  return out;
}

/** 글에 든 첫 이름(제안 이름 먼저 → 다른 이름) — 없으면 null. */
function namedIn(text: string, name: string, otherNames: readonly string[]): string | null {
  return namesOf(name, otherNames).find((n) => textNamesAffiliation(text, n)) ?? null;
}

/** 규칙 — 인용에 기관 이름(또는 그 기관의 다른 이름)이 들어 있나. */
export const quoteNamesAffiliation = (quote: string, name: string, otherNames: readonly string[] = []): boolean =>
  namedIn(quote, name, otherNames) != null;

/** 인용이 기관 이름 말고 담아야 할 낱말 수("Research Scientist, OpenAI"는 둘 · "at OpenAI"는 하나). */
export const QUOTE_MIN_CONTEXT_WORDS = 2;

/** 규칙 — 인용에 이름 말고 사람과 소속을 잇는 말이 있나: 이름 낱말을 뺀 낱말이 QUOTE_MIN_CONTEXT_WORDS 이상
 * (한중일 인용은 띄어 쓰지 않으니 이름 글자를 뺀 글자 넷 이상). 이름만인 인용은 그 이름이 페이지 어디에 있든 맞아 출처가 되지 못한다.
 * name = 인용에 든 이름(다른 이름으로 맞았으면 그 이름 — affiliationRuleProblem이 고른다). */
export function quoteHasContext(quote: string, name: string): boolean {
  const nameWords = new Set(matchTokens(name));
  if (matchTokens(quote).filter((t) => !nameWords.has(t)).length >= QUOTE_MIN_CONTEXT_WORDS) return true;
  return CJK.test(quote) && joined(quote).replace(joined(name), "").length >= 4;
}

/** 출처 주소 규칙 — https · 공개 주소(SSRF 관문) · S2 프로필이 아님. */
export function isAffiliationSourceUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || !isPublicHttpUrl(url)) return false;
  const host = u.hostname.toLowerCase();
  return !NOT_A_SOURCE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

const AS_OF_RE = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;

/** asOf → valid_from 날짜(모자란 자리는 01) — "2024" → "2024-01-01" · "2024-08" → "2024-08-01". */
export function asOfToDate(asOf: string): string {
  const m = AS_OF_RE.exec(asOf);
  if (!m) throw new Error(`asOf 형식 밖: ${asOf}`);
  return `${m[1]}-${m[2] ?? "01"}-${m[3] ?? "01"}`;
}

/** asOf 읽기 — 형식(YYYY-MM-DD·YYYY-MM·YYYY)·실재하는 날짜·1900년 이후·오늘 이전만, 아니면 null. */
export function normalizeAsOf(v: unknown, now: Date = new Date()): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  const m = AS_OF_RE.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = m[2] == null ? 1 : Number(m[2]);
  const d = m[3] == null ? 1 : Number(m[3]);
  if (y < 1900 || mo < 1 || mo > 12 || d < 1) return null;
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null; // 2월 30일 같은 날
  if (asOfToDate(s) > now.toISOString().slice(0, 10)) return null; // 미래
  return s;
}

/**
 * 답·입력 한 벌 읽기 — 꼴만(규칙은 affiliationRuleProblem): 이름·문장 trim·공백 고르기 · 주소는 trim하고 공개 http(s) 주소만(그 밖은 "" — 카드가
 * 링크로 그리는 값이라 관문 밖 주소는 남기지 않는다) · asOf 정규화. 이름도 주소도 없으면 null(남길 것이 없다). 길이는 자르지 않는다(규칙이 본다 —
 * 남길 때는 clipAffiliationProposal).
 */
export function readAffiliationProposal(
  v: { name?: unknown; url?: unknown; quote?: unknown; asOf?: unknown }, now: Date = new Date(),
): AffiliationProposal | null {
  const text = (x: unknown): string => (typeof x === "string" ? x.trim().replace(/\s+/g, " ") : "");
  const name = text(v.name);
  const quote = text(v.quote);
  const rawUrl = typeof v.url === "string" ? v.url.trim() : "";
  const url = rawUrl !== "" && isPublicHttpUrl(rawUrl) ? rawUrl : "";
  if (name === "" && url === "") return null;
  return { name, url, quote, asOf: normalizeAsOf(v.asOf, now) };
}

/** 원장에 남길 꼴 — 이름·문장을 상한에서 자른다(규칙에 걸린 페이지 덤프가 카드를 덮지 않게). */
export function clipAffiliationProposal(p: AffiliationProposal): AffiliationProposal {
  return { ...p, name: p.name.slice(0, AFFILIATION_NAME_MAX), quote: p.quote.slice(0, AFFILIATION_QUOTE_MAX) };
}

/** 규칙(머리주석) — 출처로 확인해 볼 수 있는 제안인가. 첫 문제 또는 null. otherNames = 그 기관의 다른 이름(src/institutions/other-names.ts). */
export function affiliationRuleProblem(
  p: Pick<AffiliationProposal, "name" | "url" | "quote">, otherNames: readonly string[] = [],
): AffiliationProblem | null {
  if (p.name === "") return "no_name";
  if (p.name.length > AFFILIATION_NAME_MAX) return "name_too_long";
  if (p.url === "") return "no_url";
  if (!isAffiliationSourceUrl(p.url)) return "bad_url";
  if (p.quote === "") return "no_quote";
  if (p.quote.length > AFFILIATION_QUOTE_MAX) return "quote_too_long";
  const named = namedIn(p.quote, p.name, otherNames);
  if (named == null) return "quote_lacks_name";
  if (!quoteHasContext(p.quote, named)) return "quote_lacks_context";
  return null;
}

/** 읽기 + 규칙 — 규칙 밖이면 null(문제를 말할 필요가 없는 자리 · 테스트). */
export function toAffiliationProposal(
  v: { name?: unknown; url?: unknown; quote?: unknown; asOf?: unknown }, now: Date = new Date(), otherNames: readonly string[] = [],
): AffiliationProposal | null {
  const p = readAffiliationProposal(v, now);
  return p != null && affiliationRuleProblem(p, otherNames) == null ? p : null;
}

/** 페이지 글에서 인용 찾기 — exact(인용 전체가 이어서) · window(기관 이름 — 또는 그 기관의 다른 이름 — 자리 앞뒤 창에 인용 낱말 WINDOW_COVERAGE
 *  이상) · 없으면 null. */
export function findQuoteOnPage(pageText: string, quote: string, name: string, otherNames: readonly string[] = []): "exact" | "window" | null {
  const page = matchTokens(pageText);
  const q = matchTokens(quote);
  if (q.length === 0) return null;
  if (tokenRuns(page, q).length > 0) return "exact";
  if (CJK.test(quote) && page.join("").includes(q.join(""))) return "exact";
  const qSet = new Set(q);
  for (const n of namesOf(name, otherNames)) {
    for (const [i, j] of tokenRuns(page, matchTokens(n))) {
      const win = new Set(page.slice(Math.max(0, i - q.length), j + 1 + q.length));
      let hit = 0;
      for (const t of qSet) if (win.has(t)) hit++;
      if (hit / qSet.size >= WINDOW_COVERAGE) return "window";
    }
  }
  return null;
}

/** 출처 확인 — 그 url을 받아 인용이 있는지. 던지지 않는다(받기 실패·인용 없음은 사유 있는 { ok:false }). otherNames는 findQuoteOnPage와 같다. */
export async function checkAffiliationSource(
  p: AffiliationProposal, fetchPage: FetchPage, now: () => Date = () => new Date(), otherNames: readonly string[] = [],
): Promise<AffiliationSourceCheck> {
  let page: PageText;
  try {
    page = await fetchPage(p.url);
  } catch {
    page = { ok: false, reason: "페이지를 열지 못함(연결 실패)" };
  }
  const fetchedAt = now().toISOString();
  if (!page.ok) return { ok: false, reason: page.reason, fetchedAt };
  const match = findQuoteOnPage(page.text, p.quote, p.name, otherNames);
  if (match == null) return { ok: false, reason: namedIn(page.text, p.name, otherNames) != null ? QUOTE_NOT_ON_PAGE : NAME_NOT_ON_PAGE, fetchedAt };
  return { ok: true, match, finalUrl: page.url, fetchedAt };
}
