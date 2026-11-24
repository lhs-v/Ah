/**
 * 현 소속의 "사람 차례"(2026-11-16 사용자 "파편화되지 않게 만약 검증을 못하면 Inbox로 들어오는 건가?" — 사람 판단은 인박스 한 곳 · 저자 스펙 §16.4).
 *
 * 상태는 **새 칸이 아니라 정체성 원장의 근거 칸**(author_identity_revisions.evidence.affiliationCheck)에 산다 — 마이그레이션 없음. 저자 검증기 apply가
 * 현 소속을 다룬 회차마다 그 원장 행에 결과 하나를 싣고(AffiliationCheck), 인박스의 "출처 넣기"는 사람 원장 행(actor user · profile_set)에 싣는다.
 * 그 저자의 **되돌리지 않은 원장 행 중 이 칸이 있는 최신 행**(created_at 내림 → id 내림)이 지금 상태다:
 *   sourced   출처 페이지에서 문장을 확인해 적었다(검증기 by llm · 사람 by user)
 *   kept      제안을 확인하지 못했지만 같은 이름이 이미 출처 있는 값(또는 사람이 정한 값)으로 서 있다 · 또는 지금 값은 그대로이고 출처 없던
 *             옛 값만 거뒀다 — 판단할 것이 없다
 *   awaiting  사람 차례 — 제안을 확인하지 못했거나(페이지를 못 엶·문장이 없음) 출처 없는 옛 값을 거뒀다. 사유·제안·이전 값·시각을 싣는다
 * "모름으로 두기"는 사람 원장 행을 새로 쓰지 않고 그 awaiting 행에 closed = { by: "user", at }을 단다: 사람 행(actor user ∧ action ≠ revert)은
 * 정체성 되돌리기를 막는 "사람 확정"이라(identity-revert HUMAN_AFTER) 소속을 모름으로 둔 일이 앞선 자동 판정의 되돌리기를 막으면 안 된다.
 * 되돌리기(identity-revert)가 그 원장 행을 되돌리면(reverted_by_id) 그 행의 상태는 빠지고 그 앞 행이 지금 상태가 된다(되돌리기 = 그 행 이전으로).
 *
 * 사람 차례 술어 AFFILIATION_AWAITING_USER = 지금 상태가 awaiting ∧ closed 없음 ∧ 정체성 검증을 지났고(identity_checked_at — 재검증 대기는 검증기
 * 차례) ∧ 정체성이 모호하지 않다(모호면 신원 카드가 먼저 — NOT_AMBIGUOUS) ∧ 갱신 요청이 서 있지 않다(서 있으면 "다시 찾기" 뒤 검증기 차례 — 단 시도
 * 상한(3)에 닿아 검증기가 더 집지 않으면 다시 사람 차례) ∧ 사람에게 물을 만한 저자(src/authors/worth-asking.ts — 팀 보고서를 뺀 서재 논문 3편 이상 ·
 * 2026-11-24). 인박스 author 흐름의 수(src/inbox/counts.ts)와 카드(src/inbox/load-author.ts)가 이 술어 한 벌을 같이 쓰고(정체성 모호 술어
 * AMBIGUOUS_AWAITING_USER와 겹치지 않는다 — 모호면 여기서 빠진다), 카드 근거는 loadLatestAffiliationChecks가 같은 정렬로 읽는다. 잣대에 못 미친 저자는
 * AFFILIATION_NOT_ASKED(/status 한 줄)로 센다.
 * 검증기의 다시 찾기(지금 소속만 묻는 짧은 회차 — select.ts 버킷 1·4 · 저자 스펙 §16.6)는 잣대와 무관하게 awaiting ∧ closed 없음인 저자를 본다 —
 * LATEST_CHECK_AWAITS가 그 자리와 apply 가드의 술어다.
 */
import { and, desc, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { authorIdentityRevisions, authors } from "@/db/schema";
import type { Db } from "@/db/client";
import { NOT_WORTH_ASKING_AUTHOR, WORTH_ASKING_AUTHOR } from "@/authors/worth-asking";
import { NOT_AMBIGUOUS } from "./identity-guards";
import { AUTHOR_VERIFY_MAX_ATTEMPTS } from "./attempts";
import type { AffiliationProposal } from "./affiliation-source";

/** 원장 evidence의 칸 이름. */
export const AFFILIATION_CHECK_KEY = "affiliationCheck";

/** 사람이 그 awaiting을 닫은 표지(모름으로 둠). */
export type AffiliationClosed = { by: "user"; choice: "unknown"; at: string };

export type AffiliationCheck =
  | { state: "sourced"; by: "llm" | "user"; name: string; url: string; quote: string; asOf: string | null; fetchedAt: string; match: "exact" | "window"; retracted: string[] }
  | { state: "kept"; name: string; reason: string; proposed: AffiliationProposal | null; retracted: string[] }
  | { state: "awaiting"; reason: string; proposed: AffiliationProposal | null; previous: string | null; retracted: string[]; at: string; closed?: AffiliationClosed };

export type AwaitingAffiliation = Extract<AffiliationCheck, { state: "awaiting" }>;

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);

/** 원장 evidence → 상태(형식 밖이면 null — 옛 행·다른 생산자). 제안은 이름이나 주소가 있을 때 — 규칙에 걸려 남긴 제안(2026-11-24 — 저자 스펙 §16.2)은
 *  빈 칸("")이 있을 수 있다. 주소는 http(s)만 읽는다(카드가 링크로 그린다 — 쓰는 쪽 readAffiliationProposal과 같은 관문). */
export function affiliationCheckOf(evidence: Record<string, unknown> | null | undefined): AffiliationCheck | null {
  const c = evidence?.[AFFILIATION_CHECK_KEY];
  if (c == null || typeof c !== "object" || Array.isArray(c)) return null;
  const o = c as Record<string, unknown>;
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const proposal = (v: unknown): AffiliationProposal | null => {
    if (v == null || typeof v !== "object") return null;
    const p = v as Record<string, unknown>;
    const name = str(p.name) ?? "", quote = str(p.quote) ?? "";
    const rawUrl = str(p.url);
    const url = rawUrl != null && /^https?:\/\//i.test(rawUrl.trim()) ? rawUrl : "";
    return name !== "" || url !== "" ? { name, url, quote, asOf: str(p.asOf) } : null;
  };
  if (o.state === "awaiting") {
    const cl = o.closed as Record<string, unknown> | null | undefined;
    const closed: AffiliationClosed | undefined = cl != null && typeof cl === "object" && cl.by === "user"
      ? { by: "user", choice: "unknown", at: str(cl.at) ?? "" } : undefined;
    return {
      state: "awaiting", reason: str(o.reason) ?? "", proposed: proposal(o.proposed), previous: str(o.previous),
      retracted: list(o.retracted), at: str(o.at) ?? "", ...(closed ? { closed } : {}),
    };
  }
  if (o.state === "sourced") {
    const name = str(o.name), url = str(o.url), quote = str(o.quote);
    if (!name || !url || !quote) return null;
    return {
      state: "sourced", by: o.by === "user" ? "user" : "llm", name, url, quote, asOf: str(o.asOf), fetchedAt: str(o.fetchedAt) ?? "",
      match: o.match === "window" ? "window" : "exact", retracted: list(o.retracted),
    };
  }
  if (o.state === "kept") {
    return { state: "kept", name: str(o.name) ?? "", reason: str(o.reason) ?? "", proposed: proposal(o.proposed), retracted: list(o.retracted) };
  }
  return null;
}

/** 그 저자의 지금 상태가 awaiting ∧ closed 없음인가 — 최신 상태 행 하나(되돌리지 않은 행)의 판정. SQL 한 줄(상관 부질의 — authors 행 기준).
 *  사람 차례 술어(아래)·검증기 다시 찾기 버킷(select.ts)·그 회차 apply의 전이 가드(apply.ts)가 같이 쓴다. */
export const LATEST_CHECK_AWAITS = sql`coalesce((
  select (${authorIdentityRevisions.evidence} -> 'affiliationCheck' ->> 'state') = 'awaiting'
     and (${authorIdentityRevisions.evidence} -> 'affiliationCheck' -> 'closed') is null
  from ${authorIdentityRevisions}
  where ${authorIdentityRevisions.authorId} = ${authors.id}
    and (${authorIdentityRevisions.evidence} -> 'affiliationCheck') is not null
    and ${authorIdentityRevisions.revertedById} is null
  order by ${authorIdentityRevisions.createdAt} desc, ${authorIdentityRevisions.id} desc
  limit 1
), false)`;

/** 검증기가 확인하지 못해 사람 판단을 기다리는 소속(검증기 차례가 아니다) — 사람에게 물을지는 아래 두 술어가 가른다. */
const AFFILIATION_UNRESOLVED = and(
  isNull(authors.mergedIntoId), // 합쳐진 행은 정본의 일이다(저자 스펙 §17)
  isNotNull(authors.identityCheckedAt),
  NOT_AMBIGUOUS,
  or(isNull(authors.profileRefreshRequestedAt), gte(authors.verifyAttempts, AUTHOR_VERIFY_MAX_ATTEMPTS)),
  LATEST_CHECK_AWAITS,
)!;

/** 현 소속 사람 차례 술어(머리주석) — 인박스 author 흐름의 수·카드가 같이 쓴다. */
export const AFFILIATION_AWAITING_USER = and(AFFILIATION_UNRESOLVED, WORTH_ASKING_AUTHOR)!;
/** 그 반쪽 — 묻지 않고 둔 저자(/status 한 줄 — src/ops/status-data.ts). 저자 페이지의 "지금 소속: 확인된 기록 없음"은 그대로다. */
export const AFFILIATION_NOT_ASKED = and(AFFILIATION_UNRESOLVED, NOT_WORTH_ASKING_AUTHOR)!;

/** 저자별 지금 상태 행(되돌리지 않은 행 중 이 칸이 있는 최신 — 술어와 같은 정렬). 상태를 못 읽는 행은 건너뛰지 않고 그대로 "최신"이다(null). */
export async function loadLatestAffiliationChecks(
  db: Db, authorIds: readonly string[],
): Promise<Map<string, { revisionId: string; createdAt: Date; check: AffiliationCheck | null }>> {
  const ids = [...new Set(authorIds)];
  const out = new Map<string, { revisionId: string; createdAt: Date; check: AffiliationCheck | null }>();
  if (ids.length === 0) return out;
  const rows = await db
    .select({ id: authorIdentityRevisions.id, authorId: authorIdentityRevisions.authorId, evidence: authorIdentityRevisions.evidence, createdAt: authorIdentityRevisions.createdAt })
    .from(authorIdentityRevisions)
    .where(and(
      inArray(authorIdentityRevisions.authorId, ids),
      sql`(${authorIdentityRevisions.evidence} -> 'affiliationCheck') is not null`,
      isNull(authorIdentityRevisions.revertedById),
    ))
    .orderBy(desc(authorIdentityRevisions.createdAt), desc(authorIdentityRevisions.id));
  for (const r of rows) {
    if (!out.has(r.authorId)) out.set(r.authorId, { revisionId: r.id, createdAt: r.createdAt, check: affiliationCheckOf(r.evidence) });
  }
  return out;
}

/** 지금 상태가 사람 차례인 awaiting이면 그것(카드 근거 재료) — 아니면 null. 술어의 정체성·갱신 요청 조건은 보지 않는다(호출자가 술어로 고른 저자). */
export function openAwaiting(latest: { check: AffiliationCheck | null } | undefined): AwaitingAffiliation | null {
  const c = latest?.check;
  return c?.state === "awaiting" && c.closed == null ? c : null;
}
