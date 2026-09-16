/**
 * 저자 verdict 파서(스펙 §4.4) — **던지지 않고 빈손(null) 착지**(benchmark/parse.ts·parsePassDOutput 규율).
 * 계약 시그니처 parse(raw)와의 차이: mode·현 S2 id는 대상마다 다르므로 ctx로 받고 팩토리가 클로저로 닫는다.
 * 빈손 조건: JSON 부재 · initial에서 identity.verdict 화이트리스트 밖 · reason 빈 문자열 · mismatch인데 후보 id가
 * 현 id(모순). 절은 없어도 성립(정체성만으로 인입 성립). **PII 게이트**: 이메일·전화 패턴이 절 본문에 있으면
 * 그 절만 null(미저장 — unparsed 집계가 아니다). refresh에는 identity 블록이 없다 — 실려 와도 읽지 않는다
 * (되돌린 튜플을 갱신 회차가 덮는 경로의 원천 봉쇄 — §4.3).
 */
import { AUTHOR_LINK_KINDS, SECTION_KEYS, type AuthorLink } from "@/db/schema";
import type { SectionProposals } from "@/classify/section-write";
import { extractJson, parseLinks, toPassDSection } from "@/notes/types";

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

export type AuthorVerdict =
  | { mode: "initial"; identity: AuthorIdentityVerdict; canonicalName: string | null; aliases: string[];
      currentAffiliation: string | null; sections: AuthorSectionProposals; links: AuthorLink[] | null }
  | { mode: "refresh"; sections: AuthorSectionProposals; changes: string[]; currentAffiliation: string | null; links: AuthorLink[] | null };

export type ParseAuthorVerdictCtx = { mode: AuthorVerdict["mode"]; currentS2AuthorId: string | null };

/** PII 패턴(스펙 §4.4·§13) — 이메일·전화. 연도 범위(2023-2024)·인용수(12,345)·arXiv id는 잡히지 않는다(테스트 핀). */
export const AUTHOR_PII_PATTERNS: readonly RegExp[] = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
  /(?:\+\d{1,3}[\s-]?)?\(?\d{2,4}\)?[\s-]\d{3,4}[\s-]\d{4}\b/,
];
export function containsPii(text: string): boolean {
  return AUTHOR_PII_PATTERNS.some((re) => re.test(text));
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const strArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()) : [];

function sectionsOf(v: unknown): AuthorSectionProposals {
  const src = (v != null && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const out = {} as AuthorSectionProposals;
  for (const key of SECTION_KEYS) {
    const p = toPassDSection(src[key]);
    // PII 게이트 — 그 절만 null 착지(정체성·다른 절은 산다).
    out[key] = p != null && p !== "no_change" && containsPii(p.text) ? null : p;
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
  if (typeof j !== "object" || j === null) return null;
  const sections = sectionsOf(j.sections);
  const links = parseLinks(j.links, AUTHOR_LINK_KINDS);
  const currentAffiliation = str(j.currentAffiliation);

  if (ctx.mode === "refresh") {
    return { mode: "refresh", sections, changes: strArr(j.changes), currentAffiliation, links };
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

  return {
    mode: "initial",
    identity: { verdict: verdict as AuthorIdentityVerdictKind, s2AuthorId, reason, evidence: strArr(id.evidence) },
    canonicalName: str(j.canonicalName),
    aliases: strArr(j.aliases),
    currentAffiliation,
    sections,
    links,
  };
}
