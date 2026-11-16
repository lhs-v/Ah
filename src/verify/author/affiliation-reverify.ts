/**
 * 출처 없는 현 소속 다시 묻기(한 번 — scripts/request-affiliation-reverify.ts가 부른다 · 저자 스펙 §16.5).
 *
 * 11-16 이전 검증기(프롬프트 ap1)는 현 소속을 이름 한 줄로 적었고 관찰 근거는 정체성 사유뿐이었다(실DB 서 있는 author_verify 94건 — 소속 URL·
 * 원문 인용 0). 새 검증기(ap2)는 출처 페이지에서 문장을 확인해야 적고, refresh 회차는 출처 없는 옛 값을 거둔다(apply.ts). 그 회차를 부르는 것이
 * 이 함수다 — 그런 관찰이 서 있는 저자에게 **갱신 요청**을 세운다(저자 페이지 [갱신] 버튼 · refresh API와 같은 두 칸):
 *   profile_refresh_requested_at = 지금(UTC 벽시계 — API와 같은 new Date() · 세션 tz UTC) · verify_attempts = 0.
 * 대상 = 그런 관찰이 있는 저자 ∧ 정체성 검증을 지났다(identity_checked_at — refresh 가드 술어) ∧ 모호가 아니다(NOT_AMBIGUOUS — refresh API 409와
 * 같은 규율: 모호 저자의 플래그는 러너가 집지 않는 유령이 된다) ∧ 이미 요청이 서 있고 시도가 상한 전이면 건드리지 않는다(이미 줄에 있다 —
 * 앞선 요청의 순서를 지킨다).
 * 이 두 칸만 쓴다 — 데몬을 내리지 않아도 된다(웹의 [갱신] 버튼과 같은 쓰기이고, 러너 apply의 refresh 가드가 경쟁을 가린다). 잡 수동 요청
 * (job_policy)은 세우지 않는다 — verify.author가 정해진 간격·시간당 상한으로 집는다(서두르려면 잡 관리의 [지금 실행]).
 */
import { and, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { authors, entityRelations } from "@/db/schema";
import type { Db } from "@/db/client";
import { NOT_AMBIGUOUS } from "./identity-guards";
import { AUTHOR_VERIFY_MAX_ATTEMPTS } from "./select";

export type AffiliationReverifyReport = {
  apply: boolean;
  /** 서 있는 author_verify 관찰 중 근거에 출처(url·quote)가 없는 것. */
  unsourcedObservations: number;
  /** 그런 관찰이 있는 저자. */
  authors: number;
  /** 그중 정체성 검증 전(재검증 대기 — 검증기 initial 차례)·모호(사람 차례) — 건드리지 않는다. */
  skippedUnchecked: number;
  skippedAmbiguous: number;
  /** 이미 갱신 요청이 서 있고 시도가 상한 전 — 건드리지 않는다. */
  alreadyRequested: number;
  /** 요청을 세울(세운) 저자. */
  requested: number;
  /** 요청 대상 slug(정렬 — 확인용). */
  slugs: string[];
};

/** 근거에 출처가 없다 — url·quote 중 하나라도 비었다(relations.ts observationAffiliationSource의 SQL 꼴). */
const UNSOURCED = sql`(coalesce(${entityRelations.evidence} ->> 'url', '') = '' or coalesce(${entityRelations.evidence} ->> 'quote', '') = '')`;

export async function requestAffiliationReverify(
  db: Db, opts: { apply: boolean; now?: Date },
): Promise<AffiliationReverifyReport> {
  const obs = await db.select({ authorId: entityRelations.subjectId })
    .from(entityRelations)
    .where(and(
      eq(entityRelations.subjectKind, "author"), eq(entityRelations.kind, "affiliated_with"), eq(entityRelations.source, "author_verify"),
      isNull(entityRelations.supersededBy), UNSOURCED,
    ));
  const ids = [...new Set(obs.map((o) => o.authorId))];
  const report: AffiliationReverifyReport = {
    apply: opts.apply, unsourcedObservations: obs.length, authors: ids.length,
    skippedUnchecked: 0, skippedAmbiguous: 0, alreadyRequested: 0, requested: 0, slugs: [],
  };
  if (ids.length === 0) return report;
  const rows = await db.select({
    id: authors.id, slug: authors.slug, checkedAt: authors.identityCheckedAt, verdict: authors.identityVerdict,
    requestedAt: authors.profileRefreshRequestedAt, attempts: authors.verifyAttempts,
  }).from(authors).where(inArray(authors.id, ids));
  const targets: { id: string; slug: string }[] = [];
  for (const r of rows) {
    if (r.checkedAt == null) report.skippedUnchecked++;
    else if (r.verdict === "ambiguous") report.skippedAmbiguous++;
    else if (r.requestedAt != null && r.attempts < AUTHOR_VERIFY_MAX_ATTEMPTS) report.alreadyRequested++;
    else targets.push({ id: r.id, slug: r.slug });
  }
  report.requested = targets.length;
  report.slugs = targets.map((t) => t.slug).sort();
  if (!opts.apply || targets.length === 0) return report;
  // 같은 술어를 쓰기 문장에도 건다 — 셈과 쓰기 사이에 사람이 재검증·확정을 눌렀으면 그 행은 건너뛴다(그 쪽이 이긴다).
  await db.update(authors)
    .set({ profileRefreshRequestedAt: opts.now ?? new Date(), verifyAttempts: 0 })
    .where(and(
      inArray(authors.id, targets.map((t) => t.id)), isNotNull(authors.identityCheckedAt), NOT_AMBIGUOUS,
      sql`not (${authors.profileRefreshRequestedAt} is not null and ${lt(authors.verifyAttempts, AUTHOR_VERIFY_MAX_ATTEMPTS)})`,
    ));
  return report;
}
