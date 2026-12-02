/**
 * 저자 verdict 파서(스펙 §4.4) — **던지지 않고 빈손(null) 착지**(benchmark/parse.ts·parseEnrichOutput 규율).
 * 계약 시그니처 parse(raw)와의 차이: mode·현 S2 id는 대상마다 다르므로 ctx로 받고 팩토리가 클로저로 닫는다.
 * 빈손 조건: JSON 부재 · initial에서 identity.verdict 화이트리스트 밖 · reason 빈 문자열 · mismatch인데 후보 id가
 * 현 id(모순). 절은 없어도 성립(정체성만으로 인입 성립). refresh에는 identity 블록이 없다 — 실려 와도 읽지 않는다
 * (되돌린 튜플을 갱신 회차가 덮는 경로의 원천 봉쇄 — §4.3).
 *
 * **PII 게이트**(§4.4·§13)는 LLM이 돌려주는 **자유 문자열 전부**에 건다 — 절 본문만 막으면 같은 이메일이
 * 원장 reason·러너 로그·화면 이력 한 줄로 그대로 샌다. 걸린 문자열 **하나만** 버린다(판정은 산다):
 *   • 절 본문 → 그 절만 null(미저장 — unparsed 집계가 아니다)
 *   • identity.reason → PII_REASON_DISCARDED로 치환(reason은 verdict의 필수 짝이라 통째 빈손은 과하다 —
 *     판정을 버리면 그 저자는 attempts만 쌓다가 3회 실패로 멈춘다)
 *   • changes[] 원소 → 그 원소만 탈락 · currentAffiliation의 이름·주소·문장 → 그 칸만 ""(아래 문단 — 둘 다 비면 null)
 * evidence[]는 게이트 밖이다 — 겹침 근거(논문 제목·k/N)라 사람 연락처가 들어올 자리가 아니고, 화면에
 * 직접 뜨지 않고 원장 evidence JSON에만 남는다.
 *
 * currentAffiliation(2026-11-16 — 저자 스펙 §16)은 문자열이 아니라 { name, url, quote, asOf } | null이다(initial·refresh·affiliation 공통).
 * 여기서는 **꼴만** 읽는다(affiliation-source.ts readAffiliationProposal — trim·공백 고르기 · 주소는 공개 http(s)만 · asOf는 YYYY-MM-DD·YYYY-MM·YYYY,
 * 미래·형식 밖은 null). 규칙(이름·주소·문장·길이·문장에 기관 이름과 맥락)은 apply가 그 기관의 다른 이름과 함께 본다(affiliationRuleProblem —
 * 인박스 "출처 넣기" API와 한 벌) — 2026-11-24부터 규칙에 걸린 제안도 버리지 않고 사유와 함께 원장·인박스 카드에 남긴다(저자 스펙 §16.2).
 * 객체가 아니면(옛 문자열 꼴 포함) null. PII 게이트는 칸마다: 이름·주소·문장 중 걸린 칸만 비운다("" — 그 칸은 남기지 않는다 · 판정·절은 산다).
 * affiliation 모드(지금 소속만 다시 찾는 짧은 회차 — 저자 스펙 §16.6)의 답은 { currentAffiliation }뿐이다 — 칸이 없으면 못 읽은 답(빈손)이고, null은
 * "출처 있는 지금 소속을 못 찾음"이다.
 */
import { AUTHOR_LINK_KINDS, type AuthorLink } from "@/db/schema";
import { PROMPT_SECTION_KEYS } from "@/classify/entity-kind-tables";
import { leavesEmptySectionUnanswered, type SectionProposals } from "@/classify/section-write";
import type { SectionKey } from "@/classify/entity-description";
import { extractJson, isSectionText, parseLinks, toEnrichSection } from "@/notes/types";
import { readAffiliationProposal, type AffiliationProposal } from "./affiliation-source";

export const AUTHOR_IDENTITY_VERDICTS = ["confirmed", "mismatch", "ambiguous"] as const;
export type AuthorIdentityVerdictKind = (typeof AUTHOR_IDENTITY_VERDICTS)[number];

export type AuthorIdentityVerdict = {
  verdict: AuthorIdentityVerdictKind;
  /** mismatch의 후보 id(없으면 null) — confirmed·ambiguous에서도 실려 오면 보존만(apply는 mismatch에서만 본다). */
  s2AuthorId: string | null;
  reason: string;
  evidence: string[];
};
/** 절 제안 = T4 section-write의 정본 타입(Partial — 키 부재 = 그 절 무접촉). 별칭만 둔다(2벌 선언 금지). */
export type AuthorSectionProposals = SectionProposals;

/** currentAffiliation은 답 그대로의 꼴(규칙 전 — 머리주석)이다. */
export type AuthorVerdict =
  | { mode: "initial"; identity: AuthorIdentityVerdict; canonicalName: string | null; aliases: string[];
      currentAffiliation: AffiliationProposal | null; sections: AuthorSectionProposals; links: AuthorLink[] | null }
  | { mode: "refresh"; sections: AuthorSectionProposals; changes: string[]; currentAffiliation: AffiliationProposal | null; links: AuthorLink[] | null }
  | { mode: "affiliation"; currentAffiliation: AffiliationProposal | null }
  /** 내 서재에서만(2026-11-27 — select 버킷 5): sections.usage 하나. 다른 절은 읽지 않는다. */
  | { mode: "library"; sections: Pick<AuthorSectionProposals, "usage"> };

/** emptyKeys = 프롬프트를 만들 때 비어 있던 열린 칸(section-write.ts emptyOpenSectionKeys — 팩토리가 buildPrompt에서 채운다). 처음 쓰는 칸이라
 *  본문이나 not_found만 받는다(2026-12-02) — 신원이 같은 사람인 첫 회차와 갱신 회차에서, 빈 칸을 비워 둔 답은 못 읽은 답(빈손)이다. */
/** mustRewrite = library 회차의 지금 글이 글 규율을 어긴다(2026-12-02 — select ruleProblems): 이번에는 본문만 받는다(no_change·판정 없음은 빈손). */
export type ParseAuthorVerdictCtx = { mode: AuthorVerdict["mode"]; currentS2AuthorId: string | null; emptyKeys?: readonly SectionKey[]; mustRewrite?: boolean };

/**
 * PII 패턴(스펙 §4.4·§13) — 이메일·전화. 연도 범위(2023-2024·"2010-2015 2016-2020")·인용수(12,345)·
 * arXiv id는 잡히지 않는다(테스트 핀).
 *
 * 전화 패턴의 두 조임쇠는 **거짓 양성 대책**이다(리뷰 라운드 1 Minor 2 — 4-4-4 충돌: 옛 패턴은 첫 그룹이
 * `\d{2,4}`라 "2010-2015 2016"을 전화로 읽어 그 절을 조용히 버렸다):
 *   - 첫 그룹을 `\d{2,3}`으로 좁힌다(국번은 2~3자리 — 4자리 연도가 시작 토큰이 될 수 없다).
 *   - 앞뒤에 숫자 경계(`(?<!\d)`·`(?!\d)`)를 세운다 — 없으면 "2010"의 뒤 3자리("010")로 시작해 같은 오독이 산다.
 */
export const AUTHOR_PII_PATTERNS: readonly RegExp[] = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
  /(?<!\d)(?:\+\d{1,3}[\s-]?)?\(?\d{2,3}\)?[\s-]\d{3,4}[\s-]\d{4}(?!\d)/,
];
export function containsPii(text: string): boolean {
  return AUTHOR_PII_PATTERNS.some((re) => re.test(text));
}

/** identity.reason이 PII에 걸렸을 때 그 자리에 남기는 문구(verdict는 그대로 산다 — 머리주석). */
export const PII_REASON_DISCARDED = "개인정보 패턴으로 사유 폐기";

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/** 현 소속 칸(머리주석) — 꼴만 읽고 PII에 걸린 칸은 비운다. 객체가 아니거나 남길 것(이름·주소)이 없으면 null. */
function affiliationOf(v: unknown): AffiliationProposal | null {
  if (v == null || typeof v !== "object" || Array.isArray(v)) return null;
  const p = readAffiliationProposal(v as Record<string, unknown>);
  if (p == null) return null;
  const clean = { ...p, name: containsPii(p.name) ? "" : p.name, url: containsPii(p.url) ? "" : p.url, quote: containsPii(p.quote) ? "" : p.quote };
  return clean.name === "" && clean.url === "" ? null : clean;
}
const strArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()) : [];

function sectionsOf(v: unknown): AuthorSectionProposals {
  const src = (v != null && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const out = {} as AuthorSectionProposals;
  for (const key of PROMPT_SECTION_KEYS.author) {
    const p = toEnrichSection(src[key]);
    // PII 게이트 — 그 절만 null 착지(정체성·다른 절은 산다). not_found의 "찾아본 것"도 이력 reason으로 나가므로 같은 게이트.
    const free = isSectionText(p) ? p.text : p != null && p !== "no_change" ? p.notFound : null;
    out[key] = free != null && containsPii(free) ? null : p;
  }
  return out;
}

export function parseAuthorVerdict(raw: string, ctx: ParseAuthorVerdictCtx): AuthorVerdict | null {
  let j: Record<string, unknown>;
  try {
    j = extractJson(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  // 배열도 typeof "object"다 — j.identity·j.sections를 못 읽으니 빈손이 정직하다(리뷰 라운드 1 Minor 5).
  // ⚠ `Array.isArray`는 지금 **도달 불가한 방어**다: extractJson이 "첫 { ~ 마지막 }"을 잘라 파싱하므로
  // 최상위 배열은 여기까지 오지 못한다(원소 2개 이상이면 slice가 깨져 throw → 위 catch가 null, 원소 1개면
  // 그 객체 자체가 j가 된다 — 관용). extractJson의 반환 계약이 `unknown`이라 그 구현이 바뀌어도 이 파서가
  // 배열을 객체처럼 읽는 일은 없게 세워 둔다. 테스트는 도달 가능한 경로(원소 2개)만 핀으로 박는다.
  if (typeof j !== "object" || j === null || Array.isArray(j)) return null;
  const currentAffiliation = affiliationOf(j.currentAffiliation);
  // 지금 소속만 묻는 회차 — 답의 칸은 하나다. 칸이 없으면 무엇을 답했는지 모른다(빈손 — 시도 1회).
  if (ctx.mode === "affiliation") return "currentAffiliation" in j ? { mode: "affiliation", currentAffiliation } : null;
  const sections = sectionsOf(j.sections);
  // 내 서재에서만 묻는 회차 — 답의 칸은 sections.usage 하나다. 칸이 없으면 무엇을 답했는지 모른다(빈손 — 시도 1회). 다른 절은 버린다.
  if (ctx.mode === "library") {
    const src = j.sections != null && typeof j.sections === "object" ? (j.sections as Record<string, unknown>) : null;
    if (src == null || !("usage" in src)) return null;
    if (ctx.mustRewrite === true && (!isSectionText(sections.usage) || leavesEmptySectionUnanswered({ usage: sections.usage }, ["usage"]))) return null; // 규율을 어긴 글 — 본문(한국어)만
    return { mode: "library", sections: { usage: sections.usage } };
  }
  const links = parseLinks(j.links, AUTHOR_LINK_KINDS);

  if (ctx.mode === "refresh") {
    if (leavesEmptySectionUnanswered(sections, ctx.emptyKeys ?? [])) return null; // 빈 칸을 비워 둔 답(머리 ParseAuthorVerdictCtx)
    // changes[]는 원장 reason 접두·러너 로그로 그대로 나간다 — 걸린 원소만 뺀다(나머지 변경 요약은 산다).
    return { mode: "refresh", sections, changes: strArr(j.changes).filter((c) => !containsPii(c)), currentAffiliation, links };
  }

  const id = (j.identity != null && typeof j.identity === "object" ? j.identity : null) as Record<string, unknown> | null;
  if (id == null) return null;
  const verdict = id.verdict;
  if (typeof verdict !== "string" || !(AUTHOR_IDENTITY_VERDICTS as readonly string[]).includes(verdict)) return null;
  const reason = str(id.reason);
  if (reason == null) return null;
  const s2AuthorId = str(id.s2AuthorId);
  // mismatch인데 후보가 현 id — "다른 사람"이라면서 같은 id를 지목한 모순 → 판정 전체 빈손.
  if (verdict === "mismatch" && s2AuthorId != null && s2AuthorId === ctx.currentS2AuthorId) return null;
  // 같은 사람이면 소개·내 서재에서를 쓰는 갈래다 — 빈 칸을 비워 둔 답은 빈손(애매·다른 사람은 소개를 쓰지 않는 갈래라 그대로 받는다).
  if (verdict === "confirmed" && leavesEmptySectionUnanswered(sections, ctx.emptyKeys ?? [])) return null;

  return {
    mode: "initial",
    // reason은 원장 행·화면 이력 한 줄로 그대로 나간다 — PII면 문구를 갈아 끼우고 판정은 살린다.
    identity: {
      verdict: verdict as AuthorIdentityVerdictKind, s2AuthorId,
      reason: containsPii(reason) ? PII_REASON_DISCARDED : reason,
      evidence: strArr(id.evidence),
    },
    canonicalName: str(j.canonicalName),
    aliases: strArr(j.aliases),
    currentAffiliation,
    sections,
    links,
  };
}
