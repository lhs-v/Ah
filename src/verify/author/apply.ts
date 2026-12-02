/**
 * 저자 검증기 — 인입 apply(스펙 §4.5·§5.1). 모든 쓰기를 **한 트랜잭션**, 첫 문장은 **전이 가드 UPDATE**
 * (benchmark/apply.ts:69-82 "전이 먼저·사람 우선" 계승): 0행이면 아무것도 쓰지 않고 failed 착지 —
 * 되돌리기·재검증·setS2 API(웹)와 러너가 어느 순서로 겹쳐도 뒤 쓰기가 실패한다.
 * 트랜잭션 **앞**: links HTTP 실측(저장할 갈래에서만 — 안 실을 URL에 실 GET 없음) · mismatch 후보의
 * s2AuthorExists 실재 확인(네트워크) · 사전 확인 (iii)용 겹침 계산(읽기).
 * 판정별(§5.1): confirmed → 성 일치 정규화·aliases 합류·절 2·links·소속·원장 verify / mismatch+후보 → 사전 확인
 * 3종 통과 시 id 재지정·옛 id 승계·C 컬럼 null 초기화·원장 correct(**절·links·소속 무쓰기**) · 하나라도 실패 → ambiguous
 * 강등 / ambiguous·무후보 mismatch → usage만·갱신 플래그 해제·원장 verify(ambiguous). refresh(§4.5)는 identity 무쓰기 —
 * 절 reason에 결정론 diff 접두 · links 교체·소속 갱신은 원장 profile_set 행.
 * 수렴 마커(§4.7): 어느 판정이든 가드 UPDATE가 identity_checked_at을 세우고(최초 버킷 탈락), refresh는
 * requested를 내리고 AtRefresh를 채운다 — 절 전부 잠김·links 0·no_change여도 마커는 선다.
 * 현 소속(기관 스펙 §16 · 저자 스펙 §16 — 2026-11-16 출처 있는 소속): authors.current_affiliation은 날짜 있는 관찰의 캐시다 — 여기서 칸에 직접
 * 쓰지 않는다. initial confirmed·refresh·affiliation 회차만 다룬다(교정·모호 갈래는 무쓰기 그대로):
 *   ① 트랜잭션 **앞**: 답의 소속 { name, url, quote, asOf }(꼴만 읽은 것 — parse.ts)이 있으면 그 기관의 다른 이름(src/institutions/other-names.ts)을
 *      읽어 규칙을 보고(affiliation-source.ts affiliationRuleProblem — 인박스 API와 한 벌), 규칙을 지나면 그 url을 받아 quote가 페이지에 있는지 본다
 *      (checkAffiliationSource — deps.fetchPage = http-check fetchPageText의 관문·타임아웃·UA · 기관 이름 자리도 다른 이름까지).
 *   ② 확인됐으면 relations.ts settleCurrentAffiliation이 출처 없는 옛 author_verify 관찰을 거두고 새 관찰을 세운다(source author_verify ·
 *      valid_from = asOf(모자란 자리 01) 또는 검증한 날 · evidence = { url, quote, asOf, fetchedAt, revisionId, mode, match }).
 *   ③ 확인 못 했으면(제안 없음·규칙에 걸림·페이지를 못 엶·문장이 없음) 새 소속을 적지 않고, 출처 없는 옛 author_verify 관찰만 거둔다(자기 id 철회 —
 *      캐시가 비거나 사람·출처 있는 값으로 내려간다). 결과는 사람 차례(awaiting — 인박스 author 흐름의 소속 카드)이거나, 같은 이름이 이미 출처 있는
 *      값·사람 값으로 서 있으면 kept(판단할 것 없음). 정하는 규칙은 decideUnverifiedAffiliation 한 곳. 규칙에 걸린 제안도 **버리지 않는다**
 *      (2026-11-24 — 저자 스펙 §16.2): 제안(상한에서 자른 꼴)과 걸린 까닭(AFFILIATION_PROBLEM_REASON)이 awaiting에 실려 카드가 그 페이지·문장을 보이고
 *      "출처 넣기"를 미리 채운다.
 *   결과(AffiliationCheck — affiliation-review.ts)는 그 회차의 원장 행 evidence.affiliationCheck에 싣는다(사유 포함 — "어느 페이지가 무엇을 말했나 ·
 *   왜 못 적었나"가 원장에 남는다). 원장 행 id를 먼저 정해 관찰 근거에 싣는 까닭: 사람이 그 행을 되돌리면(identity-revert) 그 행이 세운 관찰을
 *   찾아 철회한다(revertAuthorAffiliation). refresh는 links가 바뀌었거나 소속 결과가 있을 때만 profile_set 행을 남긴다.
 * affiliation 회차(지금 소속만 다시 찾기 — 저자 스펙 §16.6 · select.ts 버킷 1·4): 신원·절·links 무쓰기. 첫 문장 가드는 "지금 상태가 awaiting ∧ 닫힘
 * 없음 ∧ 검증 지남 ∧ 모호 아님 ∧ 합쳐지지 않음"(LATEST_CHECK_AWAITS — 선별과 같은 술어)이고 갱신 요청을 내리며 시도를 0으로 — 그 사이 사람이 출처를
 * 넣었거나 모름으로 뒀으면 0행 → failed(사람 우선). 소속 맞추기는 위 ①~③ 그대로이고 결과는 늘 profile_set 행 하나("지금 소속만 다시 찾음").
 */
import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { authorIdentityRevisions, authors, papers, type AuthorLink, type IdentitySnapshot } from "@/db/schema";
import type { Db } from "@/db/client";
import { applySectionProposals, type SectionWriteTally } from "@/classify/section-write";
import { isSectionText } from "@/notes/types";
import type { SectionOutcomes } from "@/verify/section-log";
import { diffAuthorSnapshots, formatSnapshotDiff } from "@/ingest/author-snapshot";
import {
  CURRENT_AFFILIATION_SOURCES, dateOf, loadAuthorObservations, observationAffiliationSource, settleCurrentAffiliation,
} from "@/institutions/relations";
import type { VerifyOutcome } from "@/verify/verifier";
import { countsAsAttempt, type AttemptCause } from "@/verify/attempt";
import { computeOverlap, type OverlapResult } from "./local-evidence";
import { NOT_AMBIGUOUS, s2IdTakenByOther } from "./identity-guards";
import { AUTHOR_PROFILE_VERSION } from "./prompt";
import { refreshAuthorAliases } from "@/authors/aliases";
import type { AuthorSectionProposals, AuthorVerdict } from "./parse";
import type { AuthorTarget } from "./select";
import {
  AFFILIATION_PROBLEM_REASON, NO_SOURCED_AFFILIATION, affiliationRuleProblem, asOfToDate, checkAffiliationSource, clipAffiliationProposal, matchTokens,
  type AffiliationProposal, type AffiliationSourceCheck, type FetchPage,
} from "./affiliation-source";
import {
  AFFILIATION_CHECK_KEY, LATEST_CHECK_AWAITS, loadLatestAffiliationChecks, openAwaiting, type AffiliationCheck, type AwaitingAffiliation,
} from "./affiliation-review";
import { loadInstitutionOtherNames } from "@/institutions/other-names";

/** affiliation 회차 원장 행의 사유(저자 페이지 신원 확인 기록 한 줄 — 머리주석). */
export const AFFILIATION_ONLY_REASON = "지금 소속만 다시 찾음";

export type AuthorApplyDeps = {
  /** URL 생사 실측 — 던지지 않는 계약(VerifierDeps.httpCheck). */
  httpCheck: (url: string) => Promise<boolean>;
  /** mismatch 후보 S2 id의 실재 확인(러너 기본값 = s2AuthorDetails(id) != null — T3). */
  s2AuthorExists: (id: string) => Promise<boolean>;
  /** 현 소속 출처 페이지 받기(러너 기본값 = http-check fetchPageText) — 던지지 않는 계약(던져도 확인 실패로 착지). */
  fetchPage: FetchPage;
};

export type AuthorApplyResult = VerifyOutcome & {
  mode: AuthorVerdict["mode"];
  /** "confirmed" | "corrected→<id>" | "ambiguous" | null(refresh) — resultLogParts 재료. */
  identity: string | null;
  links: number;
  droppedLinks: number;
  skippedLocked: number;
  changes: number;
  /** 현 소속 결과(머리주석 — 원장 evidence.affiliationCheck의 state) · 다루지 않았거나 실을 것이 없으면 null. */
  affiliation: AffiliationCheck["state"] | null;
  /** awaiting·kept의 사유(로그 한 조각). */
  affiliationReason: string | null;
  /** 이번 회차가 거둔 출처 없는 옛 소속 수. */
  retractedAffiliations: number;
  /** 칸마다 저장 갈래(절을 쓴 갈래만 — 로그 줄 "소개 찾지 못함"·"버림" 재료 · verify/section-log.ts). */
  sections?: SectionOutcomes;
};

/** 같은 이름인가 — 글자·숫자 낱말을 이은 것이 같다(대소문자·공백·구두점 무시 — affiliation-source matchTokens). */
const sameAffiliationName = (a: string, b: string): boolean => matchTokens(a).join("") === matchTokens(b).join("");

/** 출처를 확인하지 못한 회차의 결과(머리주석 ③) — 순수. authoritativeBefore = 회차 앞 캐시를 세운 관찰이 사람 값이거나 출처가 있으면 그 표기.
 *  reason = proposal을 적지 못한 까닭(규칙에 걸림 — AFFILIATION_PROBLEM_REASON · 페이지 확인 실패 — 그 사유). proposal은 남길 꼴 그대로 싣는다. */
export function decideUnverifiedAffiliation(i: {
  proposal: AffiliationProposal | null;
  reason: string | null;
  prevCache: string | null;
  authoritativeBefore: string | null;
  afterCache: string | null;
  retracted: string[];
  pending: AwaitingAffiliation | null;
  at: string;
}): AffiliationCheck | null {
  if (i.proposal != null && i.authoritativeBefore != null && sameAffiliationName(i.authoritativeBefore, i.proposal.name)) {
    return { state: "kept", name: i.authoritativeBefore, reason: i.reason ?? NO_SOURCED_AFFILIATION, proposed: i.proposal, retracted: i.retracted };
  }
  const lost = i.prevCache != null && i.afterCache !== i.prevCache;
  if (i.proposal != null || lost || i.pending != null) {
    return {
      state: "awaiting", reason: i.proposal != null ? i.reason ?? NO_SOURCED_AFFILIATION : NO_SOURCED_AFFILIATION,
      proposed: i.proposal, previous: i.prevCache ?? i.pending?.previous ?? null, retracted: i.retracted, at: i.at,
    };
  }
  if (i.retracted.length > 0) {
    return { state: "kept", name: i.afterCache ?? i.prevCache ?? "", reason: "출처 없이 적혀 있던 옛 값만 거둠", proposed: null, retracted: i.retracted };
  }
  return null;
}

type AuthorRow = typeof authors.$inferSelect;

/** 원장 before/after 튜플(IdentitySnapshot — §3.2). aliases = 그때의 다른 표기 캐시(화면 이력) · identityAliases = 정체성 층이 정한 이름(되돌리기가
 *  복원하는 값 — 저자 스펙 §17.3). */
function identitySnapshot(
  r: Pick<AuthorRow, "s2AuthorId" | "s2IdAliases" | "name" | "aliases" | "identityAliases" | "currentAffiliation" | "links">,
): IdentitySnapshot {
  return {
    s2AuthorId: r.s2AuthorId, s2IdAliases: r.s2IdAliases, name: r.name, aliases: r.aliases, identityAliases: r.identityAliases,
    currentAffiliation: r.currentAffiliation, links: r.links,
  };
}

/** 성(姓) 일치 결정론(§5.1) — canonicalName 마지막 토큰이 알려진 이름(현 name·aliases) 중 하나의 마지막 토큰과 같을 때만.
 *  NFC 정규화·소문자·구두점 제거("Aur'elien"류 인코딩 잔재는 성이 아니라 이름 쪽이라 무해). */
export function surnameMatches(canonicalName: string, knownNames: readonly string[]): boolean {
  const last = (s: string) => {
    const toks = s.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").trim().split(/\s+/).filter(Boolean);
    return toks.length > 0 ? toks[toks.length - 1] : null;
  };
  const c = last(canonicalName);
  return c != null && knownNames.some((k) => last(k) === c);
}

/** 저장 전 HTTP 실측 — 실패 항목만 버린다(benchmark/apply.ts measureLinks 동형·순서 보존). */
async function measureLinks(links: readonly AuthorLink[], httpCheck: AuthorApplyDeps["httpCheck"]): Promise<{ alive: AuthorLink[]; dropped: number }> {
  const alive: AuthorLink[] = [];
  let dropped = 0;
  for (const l of links) (await httpCheck(l.url)) ? alive.push(l) : dropped++;
  return { alive, dropped };
}

/** name 정규화 + 정체성 층 이름 합류(중복 제거·자기 제외 — 저자 스펙 §17.3: 바꾼 옛 이름과 검증기가 낸 다른 이름은 identity_aliases로 가고,
 *  다른 표기 캐시 aliases는 refreshAuthorAliases가 다시 맞춘다). 성 불일치면 name은 포기하고 사유를 돌려준다. 성 대조는 알려진 이름 전부(현 name·캐시). */
function normalizeName(row: AuthorRow, canonicalName: string | null, llmAliases: string[]): { name: string; identityAliases: string[]; rejected: string | null } {
  let name = row.name;
  let rejected: string | null = null;
  const nfc = canonicalName?.normalize("NFC") ?? null;
  if (nfc != null && nfc !== row.name) {
    if (surnameMatches(nfc, [row.name, ...row.aliases])) name = nfc;
    else rejected = `canonicalName 포기(성 불일치): ${nfc}`;
  }
  const merged = [...row.identityAliases, ...(name !== row.name ? [row.name] : []), ...llmAliases];
  const identityAliases = [...new Set(merged.map((a) => a.normalize("NFC")))].filter((a) => a !== name);
  return { name, identityAliases, rejected };
}

export async function noteAuthorAttempt(db: Db, target: AuthorTarget, cause: AttemptCause): Promise<void> {
  // 호출 실패(공급자 오류·로그인 만료·apply 예외)는 저자 탓이 아니라 시도를 태우지 않는다 — 못 읽은 답만 센다(규칙 한 벌 — verify/attempt.ts).
  if (!countsAsAttempt(cause)) return;
  // 롤백된 트랜잭션 밖 단일 문장(§4.7) — 세 버킷 술어 verify_attempts < 3이 기아를 끝낸다.
  await db.update(authors).set({ verifyAttempts: sql`${authors.verifyAttempts} + 1` }).where(eq(authors.id, target.authorId));
}

export async function applyAuthorVerdict(db: Db, target: AuthorTarget, verdict: AuthorVerdict, deps: AuthorApplyDeps): Promise<AuthorApplyResult> {
  const outcomes: SectionOutcomes = {}; // 절 저장이 칸마다 채운다(아래 sections) — 절을 쓰지 않은 갈래는 빈 채로
  const base = {
    slug: target.slug, cards: target.libraryPaperCount, mode: verdict.mode, identity: null as string | null, links: 0, droppedLinks: 0, skippedLocked: 0, changes: 0,
    affiliation: null as AffiliationCheck["state"] | null, affiliationReason: null as string | null, retractedAffiliations: 0, sections: outcomes,
  };
  const failed = (failReason: string): AuthorApplyResult => ({ ...base, outcome: "failed", cards: 0, failReason });

  // ── 트랜잭션 앞: 읽기(가드 앞 상태 — diff 기준·사전 확인 (iii) 재료)·네트워크(실측·실재 확인).
  const [pre] = await db.select().from(authors).where(eq(authors.id, target.authorId)).limit(1);
  if (!pre) return failed("저자 행 없음");

  // 판정 갈래 확정 — 절·links를 쓰는 갈래에서만 HTTP 실측(안 실을 URL에 실 GET 없음).
  let kind: "confirmed" | "corrected" | "ambiguous" | "refresh" | "affiliation" | "library";
  let failedCheck: "exists" | "taken" | "overlap" | null = null;
  let overlap: OverlapResult | null = null;
  const candidate = verdict.mode === "initial" && verdict.identity.verdict === "mismatch" ? verdict.identity.s2AuthorId : null;
  if (verdict.mode === "refresh") kind = "refresh";
  else if (verdict.mode === "affiliation") kind = "affiliation";
  else if (verdict.mode === "library") kind = "library";
  else if (verdict.identity.verdict === "confirmed") kind = "confirmed";
  else if (candidate == null) kind = "ambiguous";
  else {
    // 사전 확인 (i)(iii)은 여기(네트워크·읽기), (ii)는 트랜잭션 안(다른 행 점유 — 쓰기 직전 최신값).
    const keys = target.libraryPaperIds.length === 0 ? [] : await db
      .select({ s2Id: papers.s2Id, arxivId: papers.arxivId }).from(papers).where(inArray(papers.id, target.libraryPaperIds));
    overlap = computeOverlap(keys, pre.profileSnapshot);
    if (!(await deps.s2AuthorExists(candidate))) failedCheck = "exists";
    else if (pre.profileSnapshot == null || (pre.profileSnapshot.truncated && overlap.k === 0)) failedCheck = "overlap";
    kind = failedCheck == null ? "corrected" : "ambiguous";
  }
  let alive: AuthorLink[] = [];
  let dropped = 0;
  if ((verdict.mode === "initial" || verdict.mode === "refresh") && (kind === "confirmed" || kind === "refresh") && verdict.links != null && verdict.links.length > 0) {
    ({ alive, dropped } = await measureLinks(verdict.links, deps.httpCheck));
  }
  // refresh의 결정론 diff 접두(§4.5) — 가드 UPDATE가 AtRefresh를 덮기 전 값이 기준.
  const diffPrefix = verdict.mode === "refresh" && pre.profileSnapshot != null
    ? formatSnapshotDiff(diffAuthorSnapshots(pre.profileSnapshotAtRefresh, pre.profileSnapshot)) : "";
  // 현 소속(머리주석 ①) — 소속을 다루는 갈래(confirmed·refresh·affiliation)에서만, 트랜잭션 앞(행 잠금을 쥔 채 페이지를 기다리지 않는다):
  // 그 기관의 다른 이름 → 규칙 → (규칙을 지나면) 페이지 확인. 규칙에 걸린 제안은 받지 않는다(남기기만 — ③).
  const proposal = verdict.mode !== "library" && (kind === "confirmed" || kind === "refresh" || kind === "affiliation") ? verdict.currentAffiliation : null;
  const otherNames = proposal != null && proposal.name !== "" ? await loadInstitutionOtherNames(db, proposal.name) : [];
  const problem = proposal == null ? null : affiliationRuleProblem(proposal, otherNames);
  const sourceCheck: AffiliationSourceCheck | null = proposal == null || problem != null
    ? null : await checkAffiliationSource(proposal, deps.fetchPage, undefined, otherNames);
  /** 제안을 적지 못한 까닭(③) — 규칙 · 페이지 확인 순. */
  const unverifiedReason = problem != null ? AFFILIATION_PROBLEM_REASON[problem] : sourceCheck != null && !sourceCheck.ok ? sourceCheck.reason : null;

  return db.transaction(async (tx): Promise<AuthorApplyResult> => {
    // ── 첫 문장: 전이 가드 UPDATE(사람 우선). initial/refresh/affiliation 세 WHERE(§4.5 · §16.6).
    const guarded = verdict.mode === "initial"
      ? await tx.update(authors).set({ identityCheckedAt: new Date(), verifyAttempts: 0 })
          .where(and(eq(authors.id, target.authorId), sql`${authors.identityCheckedAt} is null`)).returning()
      : verdict.mode === "library"
        // 내 서재에서만(select 버킷 5) — 선별 뒤 합쳐졌거나 재검증으로 checked_at이 내려갔으면 0행(사람 우선). 신원 판정과 무관(usage는 서재 재료뿐).
        ? await tx.update(authors).set({ verifyAttempts: 0 })
            .where(and(eq(authors.id, target.authorId), sql`${authors.identityCheckedAt} is not null`, isNull(authors.mergedIntoId))).returning()
      : verdict.mode === "affiliation"
        // 선별(select 버킷 1·4)과 같은 술어 — 그 사이 사람이 출처를 넣었거나 모름으로 뒀으면(지금 상태가 awaiting이 아니거나 닫힘) 0행.
        // 갱신 요청은 내리지 않는다 — 요청 하나 = 소속 먼저, 그다음 전체 갱신(select 버킷 1: 이 회차의 원장 행이 요청보다 새로우면 refresh).
        ? await tx.update(authors).set({ verifyAttempts: 0 })
            .where(and(
              eq(authors.id, target.authorId), sql`${authors.identityCheckedAt} is not null`, NOT_AMBIGUOUS, isNull(authors.mergedIntoId), LATEST_CHECK_AWAITS,
            )).returning()
        : await tx.update(authors).set({ profileRefreshRequestedAt: null, profileSnapshotAtRefresh: sql`${authors.profileSnapshot}`, verifyAttempts: 0 })
            .where(and(
              eq(authors.id, target.authorId), sql`${authors.identityCheckedAt} is not null`,
              // select 버킷 1과 같은 한 벌(identity-guards NOT_AMBIGUOUS): 선별 뒤 ambiguous로 바뀐 행(되돌리기·
              // 경쟁 회차)이 남은 플래그를 타고 들어와도 여기서 0행 → "사람 우선" failed 착지 — §5.1 usage 전용.
              NOT_AMBIGUOUS,
              or(sql`${authors.profileRefreshRequestedAt} is not null`, and(eq(authors.identityVerdict, "corrected"), sql`${authors.profileSnapshotAtRefresh} is null`)),
            )).returning();
    const row = guarded[0];
    if (!row) return failed("사람 우선(되돌리기·재검증과 경쟁) — 전이 가드 0행");
    const before = identitySnapshot(row);
    // 검증한 날 — 가드가 세운 시각(initial identity_checked_at)과 같은 순간의 날짜. 관찰의 valid_from이 된다.
    const verifiedOn = dateOf(verdict.mode === "initial" && row.identityCheckedAt != null ? row.identityCheckedAt : new Date());
    const sections = async (proposals: AuthorSectionProposals): Promise<SectionWriteTally> =>
      applySectionProposals(tx, { kind: "author", id: target.authorId }, proposals,
        { reviewedPaperIds: target.libraryPaperIds, version: AUTHOR_PROFILE_VERSION, sourcePaperId: null, outcomes });
    const ledger = async (v: { id?: string; action: "verify" | "correct" | "profile_set"; verdict: "confirmed" | "corrected" | "ambiguous" | null; after: IdentitySnapshot; reason: string | null; evidence: Record<string, unknown> }) =>
      tx.insert(authorIdentityRevisions).values({ ...(v.id ? { id: v.id } : {}), authorId: target.authorId, action: v.action, verdict: v.verdict, before, after: v.after, reason: v.reason, evidence: v.evidence, actor: "llm" });
    /** 현 소속 맞추기(머리주석 ②③) — 결과를 원장 근거 칸에 실을 꼴로 돌려준다(null = 실을 것 없음). 원장 행 id를 관찰 근거에 싣는다. */
    const settleAffiliation = async (revisionId: string): Promise<AffiliationCheck | null> => {
      if (proposal != null && problem == null && sourceCheck?.ok) {
        const s = await settleCurrentAffiliation(tx, {
          authorId: target.authorId,
          observation: {
            authorId: target.authorId, raw: proposal.name, source: "author_verify",
            validFrom: proposal.asOf != null ? asOfToDate(proposal.asOf) : verifiedOn,
            evidence: {
              url: proposal.url, quote: proposal.quote, asOf: proposal.asOf, fetchedAt: sourceCheck.fetchedAt,
              revisionId, mode: verdict.mode, match: sourceCheck.match,
            },
          },
        });
        return {
          state: "sourced", by: "llm", name: proposal.name, url: proposal.url, quote: proposal.quote, asOf: proposal.asOf,
          fetchedAt: sourceCheck.fetchedAt, match: sourceCheck.match, retracted: s.retracted.map((r) => r.raw),
        };
      }
      // 회차 앞 캐시를 세운 관찰(현 소속 출처 중 최신 — 캐시와 같은 정렬의 끝)이 사람 값이거나 출처가 있으면 그 표기.
      const standing = (await loadAuthorObservations(tx, [target.authorId]))
        .filter((o) => (CURRENT_AFFILIATION_SOURCES as readonly string[]).includes(o.source));
      const cur = standing.at(-1);
      const authoritativeBefore = cur != null && (cur.source === "user" || observationAffiliationSource(cur.evidence) != null) ? cur.raw : null;
      const s = await settleCurrentAffiliation(tx, { authorId: target.authorId, observation: null });
      return decideUnverifiedAffiliation({
        proposal: proposal == null ? null : clipAffiliationProposal(proposal), reason: unverifiedReason,
        prevCache: row.currentAffiliation, authoritativeBefore, afterCache: s.currentAffiliation,
        retracted: s.retracted.map((r) => r.raw),
        pending: openAwaiting((await loadLatestAffiliationChecks(tx, [target.authorId])).get(target.authorId)),
        at: new Date().toISOString(),
      });
    };
    const affiliationResult = (c: AffiliationCheck | null) => ({
      affiliation: c?.state ?? null,
      affiliationReason: c != null && c.state !== "sourced" ? c.reason : null,
      retractedAffiliations: c?.retracted.length ?? 0,
    });
    const reread = async () => (await tx.select().from(authors).where(eq(authors.id, target.authorId)).limit(1))[0];

    // ── library: 내 서재에서만(select 버킷 5) — usage 한 절 · 이력 reviewedPaperIds = 지금 서재(다음 선별의 기준선 — no_change도 남는다).
    //    신원·소개·links·소속·원장 무쓰기. 결과는 프로필 착지(profiled — vProfiled 공용)로 센다.
    if (verdict.mode === "library") {
      const tally = await sections({ usage: verdict.sections.usage });
      return { ...base, outcome: "profiled", skippedLocked: tally.skippedLocked };
    }

    // ── affiliation: 지금 소속만(머리주석) — 신원·절·links 무쓰기 · 소속 맞추기 · profile_set 행(결과가 있을 때 — 선별이 열린 awaiting을 골랐으니 늘 있다).
    if (verdict.mode === "affiliation") {
      const revisionId = randomUUID();
      const affiliation = await settleAffiliation(revisionId);
      if (affiliation != null) {
        await ledger({
          id: revisionId, action: "profile_set", verdict: null, after: identitySnapshot(await reread()), reason: AFFILIATION_ONLY_REASON,
          evidence: { mode: "affiliation", [AFFILIATION_CHECK_KEY]: affiliation },
        });
      }
      return { ...base, outcome: "profiled", ...affiliationResult(affiliation) };
    }

    // ── refresh: identity 무쓰기 — 절(접두)·links 교체·소속 맞추기·profile_set 행.
    if (verdict.mode === "refresh") {
      const prefix = [diffPrefix, ...verdict.changes].filter((s) => s !== "").join(" · ");
      const proposals = Object.fromEntries(Object.entries(verdict.sections).map(([k, p]) =>
        [k, isSectionText(p) && prefix !== "" ? { ...p, reason: `${prefix} · ${p.reason}` } : p])) as AuthorSectionProposals;
      const tally = await sections(proposals);
      const revisionId = randomUUID();
      if (alive.length > 0) await tx.update(authors).set({ links: alive }).where(eq(authors.id, target.authorId));
      const affiliation = await settleAffiliation(revisionId);
      if (alive.length > 0 || affiliation != null) {
        await ledger({
          id: revisionId, action: "profile_set", verdict: null, after: identitySnapshot(await reread()), reason: prefix || null,
          evidence: { droppedLinks: dropped, ...(affiliation != null ? { [AFFILIATION_CHECK_KEY]: affiliation } : {}) },
        });
      }
      return {
        ...base, outcome: "profiled", links: alive.length, droppedLinks: dropped, skippedLocked: tally.skippedLocked, changes: verdict.changes.length,
        ...affiliationResult(affiliation),
      };
    }

    // ── initial
    const { identity } = verdict;
    if (kind === "corrected" && candidate != null) {
      // 사전 확인 (ii): 다른 행이 s2AuthorId 또는 s2IdAliases로 점유 = 행 병합 상황(이번 사이클 밖 §5.2) → 강등.
      // 술어는 identity-guards.ts 한 벌(T6 setS2 API도 같은 함수 — K 안 2벌 금지).
      if (await s2IdTakenByOther(tx, candidate, target.authorId)) { kind = "ambiguous"; failedCheck = "taken"; }
    }

    if (kind === "corrected" && candidate != null) {
      const norm = normalizeName(row, verdict.canonicalName, verdict.aliases);
      // 옛 id 승계 + 후보가 자기 alias였으면 제거 — **현 id는 alias가 아니다**가 불변식이다(setS2 logic.ts·
      // 되돌리기 대칭과 한 벌: 되감기 한 번 뒤 다시 교정하면 후보가 이미 alias 목록에 있다).
      const s2IdAliases = [...new Set([
        ...row.s2IdAliases.filter((a) => a !== candidate),
        ...(row.s2AuthorId != null && row.s2AuthorId !== candidate ? [row.s2AuthorId] : []),
      ])];
      await tx.update(authors).set({
        s2AuthorId: candidate, s2IdAliases, name: norm.name, identityAliases: norm.identityAliases, identityVerdict: "corrected",
        // currentAffiliation은 **쓰지 않는다**(리뷰 라운드 1 Minor 1): 이 회차의 "절·links 무쓰기"와 같은 이유로,
        // 정체성이 틀린 재료(남의 S2 프로필)로 뽑은 LLM 소속도 싣지 않는다 — 다음 refresh 회차가 쓴다.
        // C 컬럼은 null로만(남의 수치·논문 목록을 남기지 않는다 — 다음 authors 잡 수확이 author_fetched_at IS NULL로 채운다).
        hIndex: null, paperCount: null, citationCount: null, authorFetchedAt: null,
        s2Affiliations: [], s2Homepage: null, profileSnapshot: null, profileSnapshotAtRefresh: null,
      }).where(eq(authors.id, target.authorId));
      await refreshAuthorAliases(tx, [target.authorId]);
      await ledger({ action: "correct", verdict: "corrected", after: identitySnapshot(await reread()), reason: identity.reason,
        evidence: { candidate, overlap: overlap && { k: overlap.k, n: overlap.n, undecidable: overlap.undecidable }, llmEvidence: identity.evidence, nameRejected: norm.rejected } });
      // 이 회차엔 절·links를 쓰지 않는다 — select 버킷 2가 다음에 refresh로 첫 프로필을 쓴다.
      return { ...base, outcome: "corrected", identity: `corrected→${candidate}` };
    }

    if (kind === "ambiguous") {
      // 무후보 mismatch·ambiguous·강등: usage(서재 궤적)만 — 서재 재료뿐이라 오인 위험이 없다. definition·links·소속 미저장.
      // definition 키를 **아예 넘기지 않는다**(Partial — T4): no_change 행조차 남기지 않아 이력이 '정체성 미확정'과 어긋나지 않는다.
      const tally = await sections({ usage: verdict.sections.usage });
      // 판정이 ambiguous면 **대기 중인 갱신 요청도 함께 내린다**: 플래그는 판정 전(또는 재검증 전)에 눌린
      // 과거의 뜻이고, 이제 §5.1이 갱신을 금지한다. 안 내리면 화면은 닫혀 있는데(상태기 idle — "요청 취소"
      // 버튼조차 없다) 플래그만 남아 사용자가 손댈 수 없는 유령이 된다. 탈출구는 setS2·재검증이다(§5.2).
      const [after] = await tx.update(authors).set({ identityVerdict: "ambiguous", profileRefreshRequestedAt: null }).where(eq(authors.id, target.authorId)).returning();
      await ledger({ action: "verify", verdict: "ambiguous", after: identitySnapshot(after), reason: identity.reason,
        evidence: { candidate, failedCheck, overlap: overlap && { k: overlap.k, n: overlap.n, undecidable: overlap.undecidable }, llmVerdict: identity.verdict, llmEvidence: identity.evidence } });
      return { ...base, outcome: "ambiguous", identity: "ambiguous", skippedLocked: tally.skippedLocked };
    }

    // confirmed
    const norm = normalizeName(row, verdict.canonicalName, verdict.aliases);
    const tally = await sections(verdict.sections);
    const revisionId = randomUUID();
    await tx.update(authors).set({
      identityVerdict: "confirmed", name: norm.name, identityAliases: norm.identityAliases,
      ...(alive.length > 0 ? { links: alive } : {}), // 실측 생존 0건이면 기존값 유지([] 저장 금지)
    }).where(eq(authors.id, target.authorId));
    await refreshAuthorAliases(tx, [target.authorId]);
    const affiliation = await settleAffiliation(revisionId);
    await ledger({ id: revisionId, action: "verify", verdict: "confirmed", after: identitySnapshot(await reread()), reason: identity.reason,
      evidence: {
        llmEvidence: identity.evidence, nameRejected: norm.rejected, droppedLinks: dropped,
        ...(affiliation != null ? { [AFFILIATION_CHECK_KEY]: affiliation } : {}),
      } });
    return {
      ...base, outcome: "profiled", identity: "confirmed", links: alive.length, droppedLinks: dropped, skippedLocked: tally.skippedLocked,
      ...affiliationResult(affiliation),
    };
  });
}
