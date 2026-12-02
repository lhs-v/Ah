/**
 * 기관 검증기 — 선별(기관 스펙 §5.2). `Verifier.select` 구현체 — **순수 읽기·결정론**(저자 select.ts 동형).
 * auto 2버킷은 항상 [](기관엔 어휘 일치·거절 명부가 없다). verify 버킷은 셋을 이어 붙인다(limit은 verify만):
 *   1. 승격 — aliases.source='pending' ∧ verify_attempts<3 ∧ **지금 어딘가에 나오는 표기**(occurrences.ts — 논문 소속·바이라인·papers.org·
 *      현재 소속 중 하나. 어디에도 없는 옛 표기는 물을 이유가 없다 — §15.6)를 raw **코드유닛 asc**로 정렬해 INSTITUTION_PROMOTE_BATCH(20)씩 묶음.
 *      묶음 1 = 호출 1 = 예산 1. batchId는 묶음 내용의 sha1 앞 8자(같은 묶음이면 회차가 달라도 같은 id — 원장 evidence·로그 ref 대조).
 *      정렬을 SQL이 아니라 JS에서 하는 이유: raw는 임의 문자열(공백·대소문자·비라틴)이라 DB collation과 코드유닛이 갈릴 수 있다 — 결정론이 우선.
 *      등장이 다시 생기면(재수확·소속 읽기) 다음 select가 그대로 집는다 — 행은 pending으로 남아 있다.
 *   2. 갱신 — checked ∧ requested ∧ merged null ∧ attempts<3, requested asc → slug asc → refresh
 *   3. 최초 — 서재 편수 ≥ INSTITUTION_ENTITY_MIN_PAPERS ∧ checked null ∧ merged null ∧ attempts<3, 편수 desc → slug asc → initial.
 *      서재 편수 = 기관의 서재 논문 한 벌(family.ts libraryMembersOf — 산하를 둔 기관은 계열 distinct · 2026-12-02 전엔 직접 링크)
 *   4. 내 서재에서 다시 쓰기(2026-11-27 — 사용자 "기관 관련해서도 동일하게 개선해줘" · 저자 select 버킷 5 동형) — checked ∧ merged null ∧ attempts<3 ∧
 *      서재 편수 ≥ 3 ∧ (마지막 LLM 검토 뒤 서재 논문이 붙음(review-baseline newSinceReview) ∨ 옛 프롬프트 버전 글이 글 규율을 어김(2026-12-02 —
 *      libraryProseProblems)) ∧ usage가 잠기지 않음, 새 논문이 많은 순 → slug asc → library
 *      (usage 절만 다시 쓰는 짧은 회차 — 소개·링크는 버튼 갱신의 일). 검토가 한 번도 없으면 아니다(첫 절은 최초 버킷).
 * 3편 도달 자동 편입 = 매 select의 카운트(별도 플래그 없음). 같은 기관이 2·3에 동시 만족하면 앞 버킷만(id dedup — 마커상 동시 만족은
 * 불가하지만 방어). `verify_attempts < INSTITUTION_VERIFY_MAX_ATTEMPTS`가 세 버킷 공통(aliases·institutions 각자 카운터 — §5.6) —
 * 상수는 schema.ts 한 원천(D21: T6 별칭 표 배지 "자동 처리 3회 실패"·institutionAliasSummary가 같은 값을 import. 여기 재선언 금지).
 */
import { createHash } from "node:crypto";
import { and, eq, gte, isNull, lt } from "drizzle-orm";
import { INSTITUTION_ENTITY_MIN_PAPERS, INSTITUTION_PROMOTE_BATCH, INSTITUTION_VERIFY_MAX_ATTEMPTS, institutionAliases, institutions } from "@/db/schema";
import type { Db } from "@/db/client";
import type { VerifierSelection } from "@/verify/verifier";
import { aliasOccurrences, isUnused } from "@/institutions/occurrences";
import { cmpStr } from "@/lib/cmp";
import { loadLibraryPaperIds, loadLlmReviewBaselines, newSinceReview } from "@/classify/review-baseline";
import { loadEntitySections } from "@/classify/entity-description";
import { libraryProseProblems } from "@/notes/prompts";
import { INSTITUTION_PROFILE_VERSION } from "./prompt";

export type InstitutionTarget =
  | { mode: "promote"; batchId: string; raws: string[] }
  | { mode: "initial" | "refresh" | "library"; institutionId: string; slug: string; libraryPaperCount: number;
      /** library만 — 지금 글이 글 규율을 어기는 곳(notes/prompts.ts libraryProseProblems · 옛 프롬프트 버전 글만). 있으면 짧은 회차가 no_change를 받지 않는다. */
      ruleProblems?: string[] };
export type PromoteTarget = Extract<InstitutionTarget, { mode: "promote" }>;
export type ProfileTarget = Extract<InstitutionTarget, { mode: "initial" | "refresh" | "library" }>;


export function promoteBatchId(raws: readonly string[]): string {
  return `promote-${createHash("sha1").update(raws.join("\n")).digest("hex").slice(0, 8)}`;
}

/**
 * 승격 버킷의 짝 — 자동 처리가 재시도 상한까지 실패해 **사람 차례**가 된 표기: institution_id IS NULL ∧ source='pending' ∧
 * verify_attempts ≥ INSTITUTION_VERIFY_MAX_ATTEMPTS. 인박스 alias 흐름의 대기 술어 **한 벌** — 수(src/inbox/counts.ts)와
 * 카드 로더(src/inbox/load-alias.ts)가 이 상수를 함께 쓴다(2026-10-04 인박스 스펙 §2 alias 행). "기관 아님" 판정(llm·manual)은
 * 기계가 끝낸 것이라 들지 않는다(H6).
 */
export const ALIAS_AWAITING_USER = and(
  isNull(institutionAliases.institutionId),
  eq(institutionAliases.source, "pending"),
  gte(institutionAliases.verifyAttempts, INSTITUTION_VERIFY_MAX_ATTEMPTS),
);

/**
 * 사람 차례 표기 — ALIAS_AWAITING_USER 중 지금 어딘가에 나오는 것만(occurrences.ts). 어디에도 없는 옛 표기는 승격 선별이 묻지 않듯
 * 사람에게도 묻지 않는다(§15.6). 인박스 소속 표기 수(inbox/counts.ts)·인박스 카드(inbox/load-alias.ts)·/institutions "3회 실패"
 * (lens-queries institutionAliasSummary)가 이 한 벌을 읽는다 — 셋이 같은 수를 보인다.
 */
export async function aliasesAwaitingUser(db: Db): Promise<(typeof institutionAliases.$inferSelect)[]> {
  const rows = await db.select().from(institutionAliases).where(ALIAS_AWAITING_USER);
  if (rows.length === 0) return [];
  const occ = await aliasOccurrences(db, rows.map((r) => r.raw));
  return rows.filter((r) => !isUnused(occ.get(r.raw)));
}

/**
 * 버킷 4 후보(머리주석 4) — 마지막 LLM 검토 뒤 이 기관 서재 논문이 붙은 기관 ∪ 옛 프롬프트 버전으로 쓴 글이 글 규율을 어기는 기관(2026-12-02 —
 * 사용자 "1번 다시 쓰는 건 진행하면 되는데": 새 논문이 붙지 않으면 규율 전 글이 남았다 · 실측 기관 58편), 새 논문이 많은 순 → slug asc
 * (review-baseline 한 자리 — 저자 select 동형). 규율로 뽑힌 글은 다시 쓰면 지금 버전이 붙어 다시 뽑히지 않는다. ruleProblems = 어긴 곳.
 */
async function libraryDue(db: Db, rows: ProfileRow[], papersOf: Map<string, string[]>): Promise<(ProfileRow & { ruleProblems: string[] })[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [baselines, sections] = await Promise.all([
    loadLlmReviewBaselines(db, "institution", ids),
    loadEntitySections(db, "institution", ids),
  ]);
  return rows
    .map((row) => {
      const baseline = baselines.get(row.id);
      const fresh = baseline === undefined ? [] : newSinceReview(papersOf.get(row.id) ?? [], baseline.reviewedPaperIds);
      const usage = sections.get(row.id)?.usage;
      // 글을 만든 버전(절 행 — 검토 행이 아니다: 갱신 회차가 no_change로 넘긴 옛 글도 옛 버전으로 남아 잡힌다)이 지금 버전이 아니고 규율을 어기면.
      const ruleProblems = baseline !== undefined && usage != null && usage.passDVersion !== INSTITUTION_PROFILE_VERSION ? libraryProseProblems(usage.text) : [];
      return { row, fresh: fresh.length, ruleProblems, locked: usage?.lockedAt != null };
    })
    .filter((x) => (x.fresh > 0 || x.ruleProblems.length > 0) && !x.locked)
    .sort((a, b) => b.fresh - a.fresh || cmpStr(a.row.slug, b.row.slug))
    .map((x) => ({ ...x.row, ruleProblems: x.ruleProblems }));
}

type ProfileRow = { id: string; slug: string; libraryPaperCount: number };

export async function selectInstitutionTargets(db: Db, limit: number): Promise<VerifierSelection<InstitutionTarget>> {
  // ① 승격 묶음
  const pending = await db.select({ raw: institutionAliases.raw }).from(institutionAliases)
    .where(and(eq(institutionAliases.source, "pending"), lt(institutionAliases.verifyAttempts, INSTITUTION_VERIFY_MAX_ATTEMPTS)));
  const occ = await aliasOccurrences(db, pending.map((r) => r.raw));
  const raws = pending.map((r) => r.raw).filter((raw) => !isUnused(occ.get(raw))).sort(cmpStr);
  const batches: InstitutionTarget[] = [];
  for (let i = 0; i < raws.length; i += INSTITUTION_PROMOTE_BATCH) {
    const chunk = raws.slice(i, i + INSTITUTION_PROMOTE_BATCH);
    batches.push({ mode: "promote", batchId: promoteBatchId(chunk), raws: chunk });
  }

  // ②③④ 프로필 — 서재 편수는 기관의 서재 논문 한 벌(review-baseline loadLibraryPaperIds → family.ts libraryMembersOf: 산하를 둔 기관은
  //   계열 distinct)로 센다(2026-12-02 — 전엔 직접 링크 상관 서브쿼리라 직접 1편·계열 5편인 Adobe가 첫 프로필 대상이 아니었다). 계열 셈은
  //   흡수·상위 사슬을 JS로 푸는 일이라(family.ts topOf) SQL 술어로 못 쓴다 — 흡수되지 않은 기관 전량을 읽어 JS에서 거른다.
  const rows = await db.select({
    id: institutions.id, slug: institutions.slug, checkedAt: institutions.profileCheckedAt,
    requestedAt: institutions.profileRefreshRequestedAt, attempts: institutions.verifyAttempts,
  }).from(institutions).where(isNull(institutions.mergedIntoId));
  const papersOf = await loadLibraryPaperIds(db, "institution", rows.map((r) => r.id));
  const live = rows.filter((r) => r.attempts < INSTITUTION_VERIFY_MAX_ATTEMPTS)
    .map((r) => ({ ...r, libraryPaperCount: papersOf.get(r.id)?.length ?? 0 }));
  const refreshRows = live.filter((r) => r.checkedAt != null && r.requestedAt != null)
    .sort((a, b) => a.requestedAt!.getTime() - b.requestedAt!.getTime() || cmpStr(a.slug, b.slug));
  const initialRows = live.filter((r) => r.checkedAt == null && r.libraryPaperCount >= INSTITUTION_ENTITY_MIN_PAPERS)
    .sort((a, b) => b.libraryPaperCount - a.libraryPaperCount || cmpStr(a.slug, b.slug));
  const libraryRows = await libraryDue(db, live.filter((r) => r.checkedAt != null && r.libraryPaperCount >= INSTITUTION_ENTITY_MIN_PAPERS), papersOf);

  const seen = new Set<string>();
  const profiles: InstitutionTarget[] = [];
  for (const [list, mode] of [[refreshRows, "refresh"], [initialRows, "initial"], [libraryRows, "library"]] as const) {
    for (const r of list) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      profiles.push({ mode, institutionId: r.id, slug: r.slug, libraryPaperCount: r.libraryPaperCount, ...("ruleProblems" in r ? { ruleProblems: r.ruleProblems } : {}) });
    }
  }
  return { autoApprove: [], autoReject: [], verify: [...batches, ...profiles].slice(0, Math.max(0, limit)) };
}

/** /status "기관 승격 대기 n · 프로필 대기 n" 카드 재료(T7 소비) — promote는 **표기 수**(사람이 훑을 양 — 묶음 수 아님), profile은 기관 수.
 *  D4: 남은 호출 수는 T7 카드 hint가 `Math.ceil(promote / INSTITUTION_PROMOTE_BATCH)`로 말한다 — 여기서 묶음 수를 따로 내지 않는다. */
export async function countInstitutionVerifyTargets(db: Db): Promise<{ promote: number; profile: number }> {
  const { verify } = await selectInstitutionTargets(db, Number.MAX_SAFE_INTEGER);
  let promote = 0;
  let profile = 0;
  for (const x of verify) { if (x.mode === "promote") promote += x.raws.length; else profile++; }
  return { promote, profile };
}
