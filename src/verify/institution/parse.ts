/**
 * 기관 verdict 파서(기관 스펙 §5.4) — **던지지 않고 빈손(null) 착지**(저자 parse.ts·parseEnrichOutput 규율). mode(와 promote의
 * 묶음 raw 목록)는 대상마다 다르므로 ctx로 받고 팩토리가 클로저로 닫는다.
 * promote: decisions[] 각 항목 `{raw, action, slug?, name?, parent?, mergedInto?, reason}` — raw가 묶음에 없는 항목·action 어휘 밖·
 * reason 없음·existing인데 slug 없음·new인데 name 없음·같은 raw 둘째 항목은 **그 항목만** 버린다(dropped로 세어 apply 결과 로그에
 * 실린다 — 파서는 로그 의존이 없다). 묶음 전체가 비면 null(→ 러너 unparsed · noteAttempt가 묶음 raw 각각 attempts+1).
 * profile: 저자 파서의 조각을 그대로 재사용한다 — extractJson·toEnrichSection(절)·parseLinks(kind 어휘만 INSTITUTION_LINK_KINDS;
 * notes/types.ts:248 — 저자 T3에서 이미 kind 매개변수화). PII 게이트는 **없다**: 저자 §4.4·§13의 게이트는 사람의 연락처를 막는
 * 장치이고 기관은 조직이다(대표 이메일·주소는 공개 정보) — 절 범위 문구(INSTITUTION_SECTION_LABEL "공개 정보 범위")가 프롬프트 쪽 반쪽.
 */
import { INSTITUTION_LINK_KINDS, type InstitutionLink } from "@/db/schema";
import { PROMPT_SECTION_KEYS } from "@/classify/entity-kind-tables";
import { leavesEmptySectionUnanswered, type SectionProposals } from "@/classify/section-write";
import type { SectionKey } from "@/classify/entity-description";
import { extractJson, isSectionText, parseLinks, toEnrichSection } from "@/notes/types";

export const INSTITUTION_DECISION_ACTIONS = ["existing", "new", "skip"] as const;
export type InstitutionDecisionAction = (typeof INSTITUTION_DECISION_ACTIONS)[number];

export type InstitutionDecision = {
  raw: string; action: InstitutionDecisionAction;
  /** existing의 기존 slug(그 외 null). */ slug: string | null;
  /** new의 공식 영문 표기(그 외 null). */ name: string | null;
  /** new의 상위 slug·흡수처 slug — 미지 slug는 apply가 null 강등(§5.5). */ parent: string | null; mergedInto: string | null;
  reason: string;
};
export type InstitutionVerdict =
  | { mode: "promote"; decisions: InstitutionDecision[]; dropped: number }
  | { mode: "initial" | "refresh"; sections: SectionProposals; links: InstitutionLink[] | null; changes: string[] }
  /** 내 서재에서만(2026-11-27 — select 버킷 4): sections.usage 하나. 다른 절은 읽지 않는다(저자 parse.ts 동형). */
  | { mode: "library"; sections: Pick<SectionProposals, "usage"> };
export type PromoteVerdict = Extract<InstitutionVerdict, { mode: "promote" }>;
export type ProfileVerdict = Extract<InstitutionVerdict, { mode: "initial" | "refresh" }>;
export type LibraryVerdict = Extract<InstitutionVerdict, { mode: "library" }>;
/** emptyKeys = 프롬프트를 만들 때 비어 있던 열린 칸(팩토리가 buildPrompt에서 채운다 — 2026-12-02): 처음 쓰는 칸이라 본문이나 not_found만 받는다. */
/** mustRewrite = library 회차의 지금 글이 글 규율을 어긴다(2026-12-02 — select ruleProblems): 이번에는 본문만 받는다(no_change·판정 없음은 빈손). */
export type ParseInstitutionVerdictCtx = { mode: "promote"; raws: readonly string[] } | { mode: "initial" | "refresh" | "library"; emptyKeys?: readonly SectionKey[]; mustRewrite?: boolean };

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const strArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()) : [];

function sectionsOf(v: unknown): SectionProposals {
  const src = (v != null && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const out = {} as SectionProposals;
  for (const key of PROMPT_SECTION_KEYS.institution) out[key] = toEnrichSection(src[key]);
  return out;
}

export function parseInstitutionVerdict(raw: string, ctx: ParseInstitutionVerdictCtx): InstitutionVerdict | null {
  let j: Record<string, unknown>;
  try {
    j = extractJson(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof j !== "object" || j === null || Array.isArray(j)) return null; // 저자 parse.ts:86-91과 같은 방어

  if (ctx.mode === "promote") {
    const inBatch = new Set(ctx.raws);
    const items = Array.isArray(j.decisions) ? j.decisions : [];
    const seen = new Set<string>();
    const decisions: InstitutionDecision[] = [];
    let dropped = 0;
    for (const it of items) {
      const d = (it != null && typeof it === "object" && !Array.isArray(it) ? it : null) as Record<string, unknown> | null;
      const rawKey = d ? str(d.raw) : null;
      const action = d?.action;
      const reason = d ? str(d.reason) : null;
      const slug = d ? str(d.slug) : null;
      const name = d ? str(d.name) : null;
      const ok = d != null && rawKey != null && inBatch.has(rawKey) && !seen.has(rawKey) && reason != null
        && typeof action === "string" && (INSTITUTION_DECISION_ACTIONS as readonly string[]).includes(action)
        && !(action === "existing" && slug == null) && !(action === "new" && name == null);
      if (!ok) { dropped++; continue; }
      seen.add(rawKey);
      const a = action as InstitutionDecisionAction;
      decisions.push({
        raw: rawKey, action: a, reason,
        slug: a === "existing" ? slug : null, name: a === "new" ? name : null,
        parent: a === "new" ? str(d.parent) : null, mergedInto: a === "new" ? str(d.mergedInto) : null,
      });
    }
    return decisions.length === 0 ? null : { mode: "promote", decisions, dropped };
  }
  // 내 서재에서만 묻는 회차 — 답의 칸은 sections.usage 하나다. 칸이 없으면 무엇을 답했는지 모른다(빈손 — 시도 1회). 다른 절은 버린다.
  if (ctx.mode === "library") {
    const src = j.sections != null && typeof j.sections === "object" ? (j.sections as Record<string, unknown>) : null;
    if (src == null || !("usage" in src)) return null;
    const usage = sectionsOf(j.sections).usage;
    if (ctx.mustRewrite === true && (!isSectionText(usage) || leavesEmptySectionUnanswered({ usage }, ["usage"]))) return null; // 규율을 어긴 글 — 본문(한국어)만
    return { mode: "library", sections: { usage } };
  }
  const sections = sectionsOf(j.sections);
  // 빈 칸을 비워 둔 답(no_change·칸 없음·이유 없는 본문·한국어가 아닌 글)은 빈손 — 검토 끝으로 남기지 않는다(러너: 큰 모델로 다시 · 시도 +1).
  if (leavesEmptySectionUnanswered(sections, ctx.emptyKeys ?? [])) return null;
  return { mode: ctx.mode, sections, links: parseLinks(j.links, INSTITUTION_LINK_KINDS), changes: ctx.mode === "refresh" ? strArr(j.changes) : [] };
}
