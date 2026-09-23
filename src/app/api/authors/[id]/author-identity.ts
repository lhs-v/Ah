/**
 * 저자 사용자 API 4종(refresh·identity·identity-revert·reverify)의 공용 재료 — 스펙 §5.3 "route 얇게 +
 * logic 순수 검증 + 트랜잭션". 넷이 같은 authors 행 읽기·같은 정체성 튜플(IdentitySnapshot)·같은 uuid
 * 검증·같은 공급자 정지 경고를 쓰므로 한 벌만 둔다(entity-sections/logic.ts UUID_RE와 같은 판단 — 형식
 * 오류는 DB에 묻기 전에 400으로 끊는다).
 *
 * **쓰기는 여기 없다** — 각 logic이 자기 트랜잭션 안에서 한다: 원장(author_identity_revisions) 행과
 * authors 갱신이 한 트랜잭션이어야 원장이 일어나지 않은 변경을 주장하지 않는다(section-edit.ts의
 * 절 upsert + user_edit 이력 원자성과 같은 논리).
 *
 * 트립와이어: 러너 apply(src/verify/author/apply.ts — T5)와 이 API는 같은 authors 행을 두고 경쟁한다.
 * 여기서 identity_checked_at을 **세우면**(setS2) 러너 initial 가드 UPDATE(`… IS NULL`)가 0행이 되어
 * 사람 판정이 이기고, **내리면**(reverify) 최초 버킷에 재선정된다(스펙 §5.4 "사람 우선").
 */
import { eq } from "drizzle-orm";
import { authors, type IdentitySnapshot, type LlmProvider } from "@/db/schema";
import type { Db } from "@/db/client";
import { PROVIDER_PAUSED_WARNING } from "@/app/entity-refresh-state";

/** uuid 형식(버전 무관 8-4-4-4-12 hex) — entity-sections/logic.ts:26과 같은 정규식. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

/** S2 author id 형식 — 숫자 문자열(실측 "39589154"). 형식 밖은 실재 확인(S2 호출)에 가기 전에 400. */
const S2_AUTHOR_ID_RE = /^\d{1,20}$/;
export function isS2AuthorId(v: unknown): v is string {
  return typeof v === "string" && S2_AUTHOR_ID_RE.test(v);
}

/**
 * 네 API가 검증·복원에 쓰는 컬럼만(K 소유 정체성 층 + 상태 마커). 지표·스냅샷(C 소유)은 읽지 않는다 —
 * 이 API들은 그 컬럼을 **null로만** 만든다(스펙 §10 소유권 표 "교정·되돌리기는 C 컬럼을 null로만").
 */
export type AuthorIdentityRow = Pick<
  typeof authors.$inferSelect,
  | "id" | "slug" | "name" | "aliases" | "s2AuthorId" | "s2IdAliases" | "currentAffiliation" | "links"
  | "identityVerdict" | "identityCheckedAt" | "verifyAttempts" | "profileRefreshRequestedAt"
>;

export async function loadAuthorIdentity(db: Db, authorId: string): Promise<AuthorIdentityRow | null> {
  const [row] = await db
    .select({
      id: authors.id, slug: authors.slug, name: authors.name, aliases: authors.aliases,
      s2AuthorId: authors.s2AuthorId, s2IdAliases: authors.s2IdAliases,
      currentAffiliation: authors.currentAffiliation, links: authors.links,
      identityVerdict: authors.identityVerdict, identityCheckedAt: authors.identityCheckedAt,
      verifyAttempts: authors.verifyAttempts, profileRefreshRequestedAt: authors.profileRefreshRequestedAt,
    })
    .from(authors)
    .where(eq(authors.id, authorId))
    .limit(1);
  return row ?? null;
}

/** 원장 before/after 튜플(스펙 §3.2 IdentitySnapshot) — 행에서 정체성 6키만 뽑는다. */
export function identitySnapshotOf(row: AuthorIdentityRow): IdentitySnapshot {
  return {
    s2AuthorId: row.s2AuthorId,
    s2IdAliases: row.s2IdAliases,
    name: row.name,
    aliases: row.aliases,
    currentAffiliation: row.currentAffiliation,
    links: row.links,
  };
}

/** 사전 확인 (ii) — 술어의 정본은 T5 `src/verify/author/identity-guards.ts`(apply와 공용, K 안 2벌 금지).
 *  여기서는 재수출만(4 logic이 이 모듈 하나만 import하는 관례 유지). */
export { s2IdTakenByOther } from "@/verify/author/identity-guards";

/** 스펙 §7 응답 warning 문구(§13 위험 "버튼이 죽어 보임") — 정본은 화면 상태기(entity-refresh-state.ts) 한 벌이고
 *  API는 재수출한다(두 벌이면 버튼 옆 문구와 요청 직후 문구가 갈린다). 실행 구조 리뉴얼(Task 10) 전에는 "검증 예산 0"이었다:
 *  수동 요청은 이제 켜짐·창·시간당 상한을 무시하고 1단위를 돌리므로(pickNextJob) 버튼을 죽게 만드는 것은
 *  **그 잡을 받을 공급자가 없는 것**(주 공급자 한도 정지 ∧ 폴백 끔 또는 반대편도 정지)뿐이다. */
export { PROVIDER_PAUSED_WARNING };

export type RunNowResponse = { ok: true; warning?: string };

/** requestJobRun(Task 8) 반환 → 응답. warning 키는 providerPaused가 있을 때만 싣는다(없으면 키 자체가 없다 —
 *  화면이 `in`으로 본다). 정지 판정은 Task 8이 요청하면서 데몬과 같은 routeProvider로 이미 했다 — 여기서 다시
 *  묻지 않는다(판정 한 벌 — R22·R33). 상세 페이지도 같은 판정(providerPausedFor)을 직접 부른다. */
export function runNowResponse(queued: { providerPaused?: LlmProvider }): RunNowResponse {
  return queued.providerPaused != null ? { ok: true, warning: PROVIDER_PAUSED_WARNING } : { ok: true };
}
