/**
 * POST /api/authors/[id]/affiliation 본체(저자 스펙 §16.4 — 인박스 저자 흐름의 "지금 소속" 카드 · 2026-11-16 사용자 "사람 판단은 인박스 한 곳").
 *   { action: "source", name, url, quote }   출처 넣기 — 그 페이지를 받아 문장을 확인한 **뒤에만** 사람 관찰(source user)로 적는다
 *   { action: "unknown" }                    모름으로 두기 — 관찰 없음. 지금 사람 차례인 원장 행(awaiting)에 closed를 단다
 *   { action: "unknown", undo: true }        모름으로 두기 되돌리기 — 그 closed를 걷는다(그 행이 아직 지금 상태일 때만)
 * "다시 찾기"는 갱신 요청 API(POST /api/authors/[id]/refresh) 그대로다(플래그 + 잡 수동 요청 — 검증기 refresh 회차가 다시 찾는다).
 *
 * 출처 넣기:
 *   입력 규칙은 검증기 답과 한 벌(affiliation-source affiliationRuleProblem — https 공개 주소·S2 프로필 아님·문장에 이름(그 기관의 다른 이름도 —
 *   src/institutions/other-names.ts · 2026-11-24)·맥락·길이 상한). 어긋나면 400(어느 칸이 틀렸는지 사람 말로 — 같은 문제 코드를 INPUT_ERROR가 옮긴다).
 *   페이지 확인(checkAffiliationSource — 관문·타임아웃·UA는 데몬과 한 벌인 http-check fetchPageText · 기관 이름 자리도 다른 이름까지)이 실패하면
 *   422 "확인하지 못했습니다 — <사유>"(아무것도 쓰지 않는다 — 카드는 덱에 돌아온다). 통과하면 한 트랜잭션: relations.ts settleCurrentAffiliation
 *   (출처 없는 옛 author_verify 관찰을 거두고 user 관찰을 세운다 — valid_from = 그 페이지 날짜(asOf — 검증기 제안과 같은 주소를 넣었으면 그 제안의
 *   asOf) 또는 오늘 · 근거 { url, quote, asOf, fetchedAt, match, revisionId, by: "inbox" }) + 사람 원장 행(profile_set · actor user · before/after ·
 *   evidence.affiliationCheck = sourced by user). 사람 행이라 그 앞의 자동 판정은 되돌릴 수 없게 된다(identity-revert HUMAN_AFTER — 되돌리면
 *   사람이 정한 소속을 옛 값으로 덮는다).
 * 모름으로 두기는 사람 원장 행을 새로 쓰지 않는다 — 소속을 모름으로 둔 일이 앞선 자동 판정의 되돌리기를 막지 않게(affiliation-review.ts 머리주석).
 *
 * 웹이 페이지를 받는다 — 저자 스펙 §7 "웹 서버는 HTTP 실측을 하지 않는다"의 예외(§16.4): 사람이 응답을 기다리는 확인 한 번이고, §7의 사유 셋
 * (claude -p 동기 호출·러너 동시 실행 가드·s2Gate 싱글턴)은 이 GET에 해당하지 않는다(대화 포착이 웹에서 S2를 묻는 것과 같은 판단).
 */
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { authorIdentityRevisions, authors } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import { dateOf, settleCurrentAffiliation } from "@/institutions/relations";
import {
  AFFILIATION_NAME_MAX, AFFILIATION_QUOTE_MAX, affiliationRuleProblem, asOfToDate, checkAffiliationSource, readAffiliationProposal,
  type AffiliationProblem, type FetchPage,
} from "@/verify/author/affiliation-source";
import {
  AFFILIATION_AWAITING_USER, AFFILIATION_CHECK_KEY, loadLatestAffiliationChecks, openAwaiting, type AffiliationCheck, type AffiliationClosed,
} from "@/verify/author/affiliation-review";
import { loadInstitutionOtherNames } from "@/institutions/other-names";
import { identitySnapshotOf, loadAuthorIdentity } from "../author-identity";
import { isUuid } from "@/lib/uuid";

type Fail = { ok: false; status: 400 | 404 | 409 | 422; error: string; message?: string };

export type SourceResult = { ok: true; revisionId: string; currentAffiliation: string | null } | Fail;
export type UnknownResult = { ok: true; revisionId: string } | Fail;

/** 원장 사유(사람 행). */
export const USER_SOURCED_REASON = "사람이 출처로 확인한 지금 소속";

/** 규칙의 문제 → 입력 안내(사람 말 — 어느 칸인지). 규칙의 정본은 affiliationRuleProblem이고 여기는 말만 고른다. */
const INPUT_ERROR: Readonly<Record<AffiliationProblem, string>> = {
  no_name: "소속 이름을 적어 주세요",
  name_too_long: `소속 이름은 ${AFFILIATION_NAME_MAX}자까지입니다`,
  no_url: "출처 주소는 https://로 시작하는 공개 웹 주소여야 합니다(S2 프로필은 출처가 아닙니다)",
  bad_url: "출처 주소는 https://로 시작하는 공개 웹 주소여야 합니다(S2 프로필은 출처가 아닙니다)",
  no_quote: "그 페이지의 문장을 적어 주세요",
  quote_too_long: `문장은 ${AFFILIATION_QUOTE_MAX}자까지입니다`,
  quote_lacks_name: "문장 안에 소속 이름이 들어 있어야 합니다",
  quote_lacks_context: "소속 이름만으로는 확인할 수 없습니다 — 그 사람이 그곳에 있다는 문장을 적어 주세요(예: Research Scientist at Google)",
};

/** 입력 칸 읽기(꼴 — readAffiliationProposal) — 이름·주소가 다 비면 빈 칸 셋(규칙이 "이름을 적어 주세요"로 받는다). */
function readInput(body: { name?: unknown; url?: unknown; quote?: unknown }, now: Date) {
  return readAffiliationProposal({ name: body.name, url: body.url, quote: body.quote, asOf: null }, now) ?? { name: "", url: "", quote: "", asOf: null };
}

/** 입력 칸 검사 — 첫 문제를 사람 말로(null = 통과). otherNames = 그 기관의 다른 이름(문장에 든 이름으로 받는다). */
export function sourceInputError(body: { name?: unknown; url?: unknown; quote?: unknown }, otherNames: readonly string[] = [], now: Date = new Date()): string | null {
  const problem = affiliationRuleProblem(readInput(body, now), otherNames);
  return problem == null ? null : INPUT_ERROR[problem];
}

export async function recordAffiliationSource(
  db: Db, authorId: string, body: { name?: unknown; url?: unknown; quote?: unknown }, deps: { fetchPage: FetchPage }, now: () => Date = () => new Date(),
): Promise<SourceResult> {
  if (!isUuid(authorId)) return { ok: false, status: 404, error: "not_found" };
  const row = await loadAuthorIdentity(db, authorId);
  if (row == null) return { ok: false, status: 404, error: "not_found", message: ENTITY_NOT_FOUND.author };
  const typed = readInput(body, now());
  const otherNames = typed.name === "" ? [] : await loadInstitutionOtherNames(db, typed.name);
  const bad = sourceInputError(body, otherNames, now());
  if (bad != null) return { ok: false, status: 400, error: bad };
  // 검증기 제안과 같은 페이지면 그 제안이 읽은 날짜를 잇는다(사람은 날짜 칸을 따로 적지 않는다).
  const pending = openAwaiting((await loadLatestAffiliationChecks(db, [authorId])).get(authorId));
  const proposal = { ...typed, asOf: pending?.proposed?.url === typed.url ? pending.proposed.asOf : null };

  const check = await checkAffiliationSource(proposal, deps.fetchPage, now, otherNames); // 네트워크는 트랜잭션 앞
  if (!check.ok) return { ok: false, status: 422, error: `확인하지 못했습니다 — ${check.reason}` };

  const revisionId = randomUUID();
  const current = await db.transaction(async (tx) => {
    const fresh = await loadAuthorIdentity(tx, authorId);
    if (fresh == null) return null;
    const before = identitySnapshotOf(fresh);
    const s = await settleCurrentAffiliation(tx, {
      authorId,
      observation: {
        authorId, raw: proposal.name, source: "user",
        validFrom: proposal.asOf != null ? asOfToDate(proposal.asOf) : dateOf(now()),
        evidence: {
          url: proposal.url, quote: proposal.quote, asOf: proposal.asOf, fetchedAt: check.fetchedAt, match: check.match, revisionId, by: "inbox",
        },
      },
    });
    const after = identitySnapshotOf((await loadAuthorIdentity(tx, authorId))!);
    const affiliationCheck: AffiliationCheck = {
      state: "sourced", by: "user", name: proposal.name, url: proposal.url, quote: proposal.quote, asOf: proposal.asOf,
      fetchedAt: check.fetchedAt, match: check.match, retracted: s.retracted.map((r) => r.raw),
    };
    await tx.insert(authorIdentityRevisions).values({
      id: revisionId, authorId, action: "profile_set", verdict: null, before, after, reason: USER_SOURCED_REASON,
      evidence: { [AFFILIATION_CHECK_KEY]: affiliationCheck }, actor: "user",
    });
    return { value: s.currentAffiliation };
  });
  if (current == null) return { ok: false, status: 404, error: "not_found", message: ENTITY_NOT_FOUND.author };
  return { ok: true, revisionId, currentAffiliation: current.value };
}

/** 모름으로 두기(머리주석) — undo면 그 표지를 걷는다. */
export async function leaveAffiliationUnknown(
  db: Db, authorId: string, opts: { undo?: boolean } = {}, now: () => Date = () => new Date(),
): Promise<UnknownResult> {
  if (!isUuid(authorId)) return { ok: false, status: 404, error: "not_found" };
  const row = await loadAuthorIdentity(db, authorId);
  if (row == null) return { ok: false, status: 404, error: "not_found", message: ENTITY_NOT_FOUND.author };
  const latest = (await loadLatestAffiliationChecks(db, [authorId])).get(authorId);

  if (opts.undo) {
    const c = latest?.check;
    if (latest == null || c?.state !== "awaiting" || c.closed == null) {
      return { ok: false, status: 409, error: "되돌릴 것이 없습니다 — 그 뒤에 다른 확인이 있었습니다" };
    }
    const undone = await db.update(authorIdentityRevisions)
      .set({ evidence: sql`${authorIdentityRevisions.evidence} #- '{affiliationCheck,closed}'` })
      .where(and(eq(authorIdentityRevisions.id, latest.revisionId), sql`${authorIdentityRevisions.revertedById} is null`))
      .returning({ id: authorIdentityRevisions.id });
    if (undone.length === 0) return { ok: false, status: 409, error: "되돌릴 것이 없습니다 — 그 뒤에 다른 확인이 있었습니다" };
    return { ok: true, revisionId: latest.revisionId };
  }

  // 지금 사람 차례인가 — 인박스 수·카드와 같은 술어(이미 처리됨·다시 찾는 중이면 409).
  const [waiting] = await db.select({ id: authors.id }).from(authors).where(and(eq(authors.id, authorId), AFFILIATION_AWAITING_USER)).limit(1);
  if (waiting == null || latest == null || openAwaiting(latest) == null) {
    return { ok: false, status: 409, error: "확인을 기다리는 소속이 없습니다(이미 처리했거나 다시 찾는 중)" };
  }
  const closed: AffiliationClosed = { by: "user", choice: "unknown", at: now().toISOString() };
  const done = await db.update(authorIdentityRevisions)
    .set({ evidence: sql`jsonb_set(${authorIdentityRevisions.evidence}, '{affiliationCheck,closed}', ${JSON.stringify(closed)}::jsonb)` })
    .where(and(
      eq(authorIdentityRevisions.id, latest.revisionId), sql`${authorIdentityRevisions.revertedById} is null`,
      sql`(${authorIdentityRevisions.evidence} -> 'affiliationCheck' -> 'closed') is null`,
    ))
    .returning({ id: authorIdentityRevisions.id });
  if (done.length === 0) return { ok: false, status: 409, error: "확인을 기다리는 소속이 없습니다(이미 처리했거나 다시 찾는 중)" };
  return { ok: true, revisionId: latest.revisionId };
}
