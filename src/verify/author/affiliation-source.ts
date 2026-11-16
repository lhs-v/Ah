/**
 * 저자 현 소속의 **출처**(2026-11-16 사용자 승인 "추천대로 해줘" — 저자 스펙 §16) — 검증기 답의 소속은 이름 하나가 아니라
 * { name, url, quote, asOf }다. 이 모듈은 그 꼴의 규칙과 "그 페이지에 그 문장이 정말 있나" 확인을 한 벌로 둔다:
 *   - 파서(parse.ts)가 답을 읽을 때: url은 https 공개 주소(S2 프로필 제외) · quote에 기관 이름이 들어 있다(quoteNamesAffiliation) ·
 *     quote에 이름 말고 사람과 소속을 잇는 말이 있다(quoteHasContext — 이름만인 인용은 그 이름이 페이지 어디에 있든 맞는다) ·
 *     asOf는 YYYY-MM-DD·YYYY-MM·YYYY(미래·형식 밖은 null — normalizeAsOf).
 *   - 검증기 apply(apply.ts — 데몬)와 인박스 "출처 넣기"(src/app/api/authors/[id]/affiliation — 웹)가 적기 전에: 그 url을 받아(fetchPageText —
 *     src/verify/http-check.ts의 관문·타임아웃·UA) quote가 페이지 글에 있는지 본다(checkAffiliationSource).
 * 비교는 **글자·숫자 낱말**로 한다(matchTokens — NFKC·소문자·구두점·공백 무시): HTML 공백·줄바꿈·문자 참조·따옴표 모양이 달라도 같은 문장이고,
 * 이어 붙인 낱말 열로 맞춰 "DeepMind"·"Deep Mind"·"Character.AI"가 같은 이름이되 낱말 경계는 지킨다("MIT"는 "submitted" 안에 없다).
 * 한중일 글자(띄어 쓰지 않거나 조사가 붙는다)는 낱말로 못 가르므로 글자·숫자만 이은 문자열의 포함으로 본다.
 * 페이지 확인은 둘 중 하나면 통과: 인용 전체가 페이지에 이어서 있다(exact) · 또는 페이지의 기관 이름 자리 앞뒤로 인용 길이만큼의 창 안에
 * 인용 낱말의 WINDOW_COVERAGE 이상이 있다(window — 검색 요약에서 옮기며 낱말 한둘이 달라진 인용).
 * 사유 문구는 사람 말이다(인박스 카드·원장 evidence에 그대로 선다 — 내부 용어 금지).
 */
import { isPublicHttpUrl, type PageText } from "@/verify/http-check";

/** 검증기 답·사람 입력의 현 소속 한 벌. asOf = 그 페이지가 그 소속에 대해 밝힌 날짜(또는 페이지 자체의 날짜) — YYYY-MM-DD·YYYY-MM·YYYY, 모르면 null. */
export type AffiliationProposal = { name: string; url: string; quote: string; asOf: string | null };

/** 페이지 확인 결과. fetchedAt = 받은 시각(ISO). ok면 finalUrl(리다이렉트 뒤)·어떻게 맞았나. */
export type AffiliationSourceCheck =
  | { ok: true; match: "exact" | "window"; finalUrl: string; fetchedAt: string }
  | { ok: false; reason: string; fetchedAt: string };

/** 페이지를 받는 의존(실전 = http-check fetchPageText · 테스트 = 가짜 — 실 네트워크 0). 던지지 않는 계약이지만 던져도 실패로 착지한다. */
export type FetchPage = (url: string) => Promise<PageText>;

/** 이름·인용 길이 상한 — 넘으면 페이지 덤프로 본다(파서·API 공용). */
export const AFFILIATION_NAME_MAX = 200;
export const AFFILIATION_QUOTE_MAX = 1000;
/** window 통과 문턱 — 인용 낱말(중복 제외) 중 이만큼이 기관 이름 자리 앞뒤 창에 있어야 한다. */
export const WINDOW_COVERAGE = 0.8;

/** 사유 문구(사람 말 — 카드·원장에 그대로). */
export const QUOTE_NOT_ON_PAGE = "페이지에서 그 문장을 찾지 못함";
export const NAME_NOT_ON_PAGE = "페이지에 그 문장도 기관 이름도 없음";
export const NO_SOURCED_AFFILIATION = "출처가 있는 지금 소속을 찾지 못함";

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

/** 파서·API 규칙 — 인용에 기관 이름이 들어 있나. */
export const quoteNamesAffiliation = (quote: string, name: string): boolean => textNamesAffiliation(quote, name);

/** 인용이 기관 이름 말고 담아야 할 낱말 수("Research Scientist, OpenAI"는 둘 · "at OpenAI"는 하나). */
export const QUOTE_MIN_CONTEXT_WORDS = 2;

/** 파서·API 규칙 — 인용에 이름 말고 사람과 소속을 잇는 말이 있나: 이름 낱말을 뺀 낱말이 QUOTE_MIN_CONTEXT_WORDS 이상
 * (한중일 인용은 띄어 쓰지 않으니 이름 글자를 뺀 글자 넷 이상). 이름만인 인용은 그 이름이 페이지 어디에 있든 맞아 출처가 되지 못한다. */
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

/** 답·입력 한 벌 → 제안(규칙 밖이면 null). 파서와 API가 같은 규칙을 쓴다 — 이름·인용 trim·길이 상한·주소 규칙·인용에 이름과 맥락. */
export function toAffiliationProposal(v: { name?: unknown; url?: unknown; quote?: unknown; asOf?: unknown }, now: Date = new Date()): AffiliationProposal | null {
  const str = (x: unknown): string | null => (typeof x === "string" && x.trim() !== "" ? x.trim().replace(/\s+/g, " ") : null);
  const name = str(v.name);
  const url = typeof v.url === "string" ? v.url.trim() : null;
  const quote = str(v.quote);
  if (name == null || url == null || quote == null) return null;
  if (name.length > AFFILIATION_NAME_MAX || quote.length > AFFILIATION_QUOTE_MAX) return null;
  if (!isAffiliationSourceUrl(url) || !quoteNamesAffiliation(quote, name) || !quoteHasContext(quote, name)) return null;
  return { name, url, quote, asOf: normalizeAsOf(v.asOf, now) };
}

/** 페이지 글에서 인용 찾기 — exact(인용 전체가 이어서) · window(기관 이름 자리 앞뒤 창에 인용 낱말 WINDOW_COVERAGE 이상) · 없으면 null. */
export function findQuoteOnPage(pageText: string, quote: string, name: string): "exact" | "window" | null {
  const page = matchTokens(pageText);
  const q = matchTokens(quote);
  if (q.length === 0) return null;
  if (tokenRuns(page, q).length > 0) return "exact";
  if (CJK.test(quote) && page.join("").includes(q.join(""))) return "exact";
  const qSet = new Set(q);
  for (const [i, j] of tokenRuns(page, matchTokens(name))) {
    const win = new Set(page.slice(Math.max(0, i - q.length), j + 1 + q.length));
    let hit = 0;
    for (const t of qSet) if (win.has(t)) hit++;
    if (hit / qSet.size >= WINDOW_COVERAGE) return "window";
  }
  return null;
}

/** 출처 확인 — 그 url을 받아 인용이 있는지. 던지지 않는다(받기 실패·인용 없음은 사유 있는 { ok:false }). */
export async function checkAffiliationSource(p: AffiliationProposal, fetchPage: FetchPage, now: () => Date = () => new Date()): Promise<AffiliationSourceCheck> {
  let page: PageText;
  try {
    page = await fetchPage(p.url);
  } catch {
    page = { ok: false, reason: "페이지를 열지 못함(연결 실패)" };
  }
  const fetchedAt = now().toISOString();
  if (!page.ok) return { ok: false, reason: page.reason, fetchedAt };
  const match = findQuoteOnPage(page.text, p.quote, p.name);
  if (match == null) return { ok: false, reason: textNamesAffiliation(page.text, p.name) ? QUOTE_NOT_ON_PAGE : NAME_NOT_ON_PAGE, fetchedAt };
  return { ok: true, match, finalUrl: page.url, fetchedAt };
}
