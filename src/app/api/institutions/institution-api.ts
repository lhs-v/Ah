/**
 * 기관 사용자 API 4종(refresh·aliases PATCH·revert·repromote)의 공용 재료 — 기관 스펙 §6 "route 얇게 +
 * logic 순수 검증 + 트랜잭션". 저자 쪽 `src/app/api/authors/[id]/author-identity.ts`의 자리이고, 같은 규율을
 * 따른다: **쓰기는 여기 없다**(각 logic이 자기 트랜잭션에서 — 원장 행·aliases 갱신·재구축이 한 트랜잭션이
 * 아니면 원장이 일어나지 않은 매핑을 주장한다).
 *
 * uuid 검증·runNow 응답은 kind 중립이라 저자 모듈에서 **재수출**한다(복사 금지 — author-identity.ts:71이
 * `s2IdTakenByOther`를 verify/author에서 재수출하는 것과 같은 수법. 문구가 두 벌이면 T6의
 * EntityRefreshButton이 kind마다 다른 warning을 읽게 된다).
 *
 * 트립와이어: 러너 apply(src/verify/institution/apply.ts — T4)와 이 API는 같은 institution_aliases 행을 두고
 * 경쟁한다. apply의 첫 문장이 `… WHERE source='pending'` 가드 UPDATE라(§5.5), 사용자가 먼저 manual로
 * 재지정했으면 0행 → failed 착지로 사람 판정이 이긴다.
 */
import { eq } from "drizzle-orm";
import { institutionAliases, institutions } from "@/db/schema";
import type { Db } from "@/db/client";

export {
  isUuid, runNowResponse, VERIFY_BUDGET_ZERO_WARNING, type RunNowResponse,
} from "@/app/api/authors/[id]/author-identity";

/** 네 API가 검증에 쓰는 컬럼만(K 소유 마커 층). 스냅샷·links(C·V 소유)는 읽지 않는다. */
export type InstitutionRow = Pick<
  typeof institutions.$inferSelect,
  "id" | "slug" | "name" | "parentId" | "mergedIntoId" | "profileCheckedAt" | "verifyAttempts" | "profileRefreshRequestedAt"
>;

export async function loadInstitution(db: Db, id: string): Promise<InstitutionRow | null> {
  const [row] = await db
    .select({
      id: institutions.id, slug: institutions.slug, name: institutions.name,
      parentId: institutions.parentId, mergedIntoId: institutions.mergedIntoId,
      profileCheckedAt: institutions.profileCheckedAt, verifyAttempts: institutions.verifyAttempts,
      profileRefreshRequestedAt: institutions.profileRefreshRequestedAt,
    })
    .from(institutions).where(eq(institutions.id, id)).limit(1);
  return row ?? null;
}

/**
 * 별칭 1행 조회 **행 잠금**(`SELECT … FOR UPDATE`) — 재지정·되돌리기 logic이 트랜잭션 **안에서만** 부른다.
 *
 * 잠금이 왜 여기 붙는가(T7 최종 리뷰 이월): 두 logic은 이 조회의 `institution_id`를 원장 `before_id`로 쓴다.
 * 그런데 러너 apply의 첫 문장은 같은 행을 갱신하는 가드 UPDATE(`… WHERE source='pending'` — T4 apply.ts:88)라,
 * 잠금 없이 읽으면 읽기와 우리 UPDATE 사이에 그 커밋이 끼어들 수 있다(READ COMMITTED). 그러면 우리 UPDATE는
 * 새 값 위에 덮이는데 원장만 **옛 before_id**를 주장한다 — 되돌리기가 없던 상태로 되감는 찢어진 이력.
 * FOR UPDATE는 그 창을 닫는다: apply의 가드 UPDATE가 이 행을 만나면 우리 트랜잭션이 끝날 때까지 기다리고,
 * 우리가 `source='manual'`로 커밋했으면 가드가 0행 → apply는 failed 착지("사람 우선"). 위 트립와이어의 강제 장치다.
 *
 * 잠금 조회는 트랜잭션 밖에서 의미가 없어(자동 커밋 문장은 즉시 잠금을 푼다) 비잠금 버전은 두지 않는다 —
 * 이 모듈의 유일한 별칭 조회다.
 */
export function aliasForUpdateQuery(db: Db, raw: string) {
  return db.select().from(institutionAliases).where(eq(institutionAliases.raw, raw)).limit(1).for("update");
}

export async function loadAliasForUpdate(db: Db, raw: string): Promise<typeof institutionAliases.$inferSelect | null> {
  const [row] = await aliasForUpdateQuery(db, raw);
  return row ?? null;
}

/**
 * raw → URL 경로 세그먼트(스펙 §6 마지막 문단). **서버는 디코드하지 않는다** — Next App Router가 params를
 * 이미 한 겹 디코드해서 준다. 여기서 한 번 더 `decodeURIComponent`를 걸면(저자 `[slug]` 페이지의 관례 —
 * src/app/authors/[slug]/page.tsx:32) 슬러그처럼 `%`가 없는 값엔 무해하지만, raw는 원문 소속 문자열이라
 * `%`가 실제로 들어올 수 있다: "50% Institute" → 인코드 "50%25 Institute" → Next 디코드 "50% Institute" →
 * 두 번째 디코드가 URIError로 던진다(500). 그래서 왕복의 정본은 **인코드 한 겹**뿐이고, 이 함수가 그 원천이다.
 *
 * 소비자: 이 모듈의 테스트(왕복 핀)와 서버 쪽 링크 생성뿐이다(D9·D23). T6 클라이언트는 `@/db/schema` 값을
 * 번들에 끌 수 없어 `encodeURIComponent`를 인라인으로 쓴다 — 같은 한 겹이라 규칙은 하나다.
 */
export function aliasRawParam(raw: string): string {
  return encodeURIComponent(raw);
}

export const ALIAS_NOT_FOUND = "해당 별칭이 없습니다";
export const MERGED_BLOCKED_ERROR = "흡수된 기관 — 갱신은 흡수처 기관에서 하세요";
export const PROFILE_PENDING_ERROR = "최초 프로필 대기 — 프로필 검증(러너 기관 검증기 initial)이 끝난 뒤 갱신할 수 있습니다";
