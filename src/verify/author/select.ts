/**
 * 저자 검증기 — 선별(저자 엔티티 스펙 §4.2). `Verifier.select` 구현체 — **순수 읽기·결정론**.
 * auto 2버킷은 항상 [](저자엔 어휘 일치·거절 명부가 없다 — verifier.ts 계약이 허용). verify 버킷은 셋을
 * 이어 붙인다(limit은 verify만 자른다):
 *   1. 갱신    — checked ∧ requested ∧ ¬ambiguous ∧ attempts<3, requested asc → refresh
 *   2. 교정 후속 — checked ∧ verdict corrected ∧ snapshot ∧ atRefresh null ∧ attempts<3, slug asc → refresh(2단 수렴 — 결정 6)
 *   3. 최초    — 서재 ≥ AUTHOR_ENTITY_MIN_PAPERS ∧ s2 ∧ snapshot ∧ checked null ∧ attempts<3, 편수 desc → slug asc → initial
 * 3편 도달 자동 편입 = 매 select의 카운트(별도 플래그 없음). 같은 저자가 1·2 술어를 동시에 만족하면
 * 1회만(id dedup — 첫 등장 유지). `verify_attempts < 3`이 세 버킷 공통이라 3회차에서 기아가 끝난다(§4.7).
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { AUTHOR_ENTITY_MIN_PAPERS, authors, paperAuthors } from "@/db/schema";
import type { Db } from "@/db/client";
import type { VerifierSelection } from "@/verify/verifier";
import { NOT_AMBIGUOUS } from "./identity-guards";
import { cmpStr } from "@/lib/cmp";

/** 재시도 상한(§4.7) — 세 버킷 술어와 페이지 배지("자동 처리 3회 실패")의 단일 원천. */
export const AUTHOR_VERIFY_MAX_ATTEMPTS = 3;

export type AuthorTarget = {
  authorId: string;
  slug: string;
  name: string;
  aliases: string[];
  s2AuthorId: string | null;
  mode: "initial" | "refresh";
  /** 서재 논문 id(코드유닛 asc) — apply의 reviewedPaperIds·프롬프트 재료·겹침 계산의 원천. */
  libraryPaperIds: string[];
  libraryPaperCount: number;
  snapshotPresent: boolean;
};

const cols = {
  id: authors.id, slug: authors.slug, name: authors.name, aliases: authors.aliases,
  s2AuthorId: authors.s2AuthorId, snapshotPresent: sql<boolean>`${authors.profileSnapshot} is not null`,
};
/** 서재 편수 — 상관 서브쿼리(paper_authors 카운트). 최초 버킷 술어·정렬 둘 다 이 식을 쓴다. */
const libraryCount = sql<number>`(select count(*) from ${paperAuthors} where ${paperAuthors.authorId} = ${authors.id})`;

export async function selectAuthorTargets(db: Db, limit: number): Promise<VerifierSelection<AuthorTarget>> {
  const attemptsOk = lt(authors.verifyAttempts, AUTHOR_VERIFY_MAX_ATTEMPTS);
  // 합쳐진 행(저자 스펙 §17)은 어느 버킷에도 들지 않는다 — 논문 행은 정본으로 갔고 검증은 정본의 일이다(남은 갱신 요청·교정 후속도).
  const live = isNull(authors.mergedIntoId);

  const refreshRows = await db.select(cols).from(authors)
    .where(and(live, isNotNull(authors.identityCheckedAt), isNotNull(authors.profileRefreshRequestedAt), NOT_AMBIGUOUS, attemptsOk))
    .orderBy(asc(authors.profileRefreshRequestedAt), asc(authors.slug));
  // NOT_AMBIGUOUS(identity-guards 한 벌)는 apply의 refresh 가드와 **같은 술어**다: 이 버킷은 판정 무관이라
  // 이미 세워진 갱신 플래그가 ambiguous 저자를 refresh로 끌어와 definition·links·소속을 의심스러운 정체성으로
  // 쓰게 된다(§5.1 usage 전용 계약 위반). 여기서 떨구고, 판정 자체가 플래그를 내린다(apply ambiguous 갈래).
  // `identityCheckedAt is not null`은 apply의 refresh 가드와의 **정합**이다(리뷰 라운드 1 — 수렴 구멍):
  // 재검증 API가 checked_at을 null로 내린 corrected 저자를 여기서 잡으면 refresh 가드가 0행 → failed →
  // attempts 3회 → 영구 탈락한다. checked_at이 null인 corrected 저자는 버킷 3(initial)이 잡는다(initial 가드와 정합).
  const followUpRows = await db.select(cols).from(authors)
    .where(and(
      live, isNotNull(authors.identityCheckedAt), eq(authors.identityVerdict, "corrected"),
      isNotNull(authors.profileSnapshot), isNull(authors.profileSnapshotAtRefresh), attemptsOk,
    ))
    .orderBy(asc(authors.slug));
  const initialRows = await db.select(cols).from(authors)
    .where(and(
      live, sql`${libraryCount} >= ${AUTHOR_ENTITY_MIN_PAPERS}`, isNotNull(authors.s2AuthorId), isNotNull(authors.profileSnapshot),
      isNull(authors.identityCheckedAt), attemptsOk,
    ))
    .orderBy(desc(libraryCount), asc(authors.slug));

  // 버킷 순서 그대로 잇고 id로 dedup(첫 등장 = 앞 버킷 우선). 버킷 안 정렬은 SQL orderBy에 맡긴다(1차 열쇠
  // requested asc·편수 desc, 2차 slug — slug는 kebab 소문자·숫자·'-'뿐이라 collation과 코드유닛이 갈리지 않는다).
  // byCodeUnit은 아래 libraryPaperIds(uuid) 정렬에만 쓴다(reviewedPaperIds 기준선의 결정론 — enrich-targets 관례).
  const seen = new Set<string>();
  const ordered: { row: (typeof refreshRows)[number]; mode: AuthorTarget["mode"] }[] = [];
  for (const [rows, mode] of [[refreshRows, "refresh"], [followUpRows, "refresh"], [initialRows, "initial"]] as const) {
    for (const row of rows) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      ordered.push({ row, mode });
    }
  }
  const verifyAll = ordered.slice(0, Math.max(0, limit));

  // 서재 논문 id 동반(한 쿼리) — apply·프롬프트가 재조회 없이 쓴다.
  const ids = verifyAll.map((x) => x.row.id);
  const links = ids.length === 0 ? [] : await db
    .select({ authorId: paperAuthors.authorId, paperId: paperAuthors.paperId })
    .from(paperAuthors).where(inArray(paperAuthors.authorId, ids));
  const papersOf = new Map<string, string[]>();
  for (const l of links) papersOf.set(l.authorId, [...(papersOf.get(l.authorId) ?? []), l.paperId]);

  const verify: AuthorTarget[] = verifyAll.map(({ row, mode }) => {
    const libraryPaperIds = (papersOf.get(row.id) ?? []).sort(cmpStr);
    return {
      authorId: row.id, slug: row.slug, name: row.name, aliases: row.aliases ?? [], s2AuthorId: row.s2AuthorId,
      mode, libraryPaperIds, libraryPaperCount: libraryPaperIds.length, snapshotPresent: row.snapshotPresent === true,
    };
  });
  return { autoApprove: [], autoReject: [], verify };
}

/** /status "저자 검증 대기" 카드 재료(T8 소비) — select 순수 읽기 재사용(limit 무한). */
export async function countAuthorVerifyTargets(db: Db): Promise<number> {
  return (await selectAuthorTargets(db, Number.MAX_SAFE_INTEGER)).verify.length;
}
