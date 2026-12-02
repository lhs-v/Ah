/**
 * 저자 검증기 — 선별(저자 엔티티 스펙 §4.2). `Verifier.select` 구현체 — **순수 읽기·결정론**.
 * auto 2버킷은 항상 [](저자엔 어휘 일치·거절 명부가 없다 — verifier.ts 계약이 허용). verify 버킷은 넷을
 * 이어 붙인다(limit은 verify만 자른다):
 *   1. 갱신    — checked ∧ requested ∧ ¬ambiguous ∧ attempts<3, requested asc → refresh. 단 지금 소속이 사람 차례로 열려 있으면(awaiting ∧ 닫힘
 *               없음 — affiliation-review LATEST_CHECK_AWAITS) affiliation(지금 소속만 묻는 짧은 회차 — 저자 스펙 §16.6): 인박스 "다시 찾기"와
 *               scripts/request-affiliation-reverify.ts가 세우는 요청이 그 회차로 간다(프로필 전체를 다시 쓰는 무거운 호출은 소속을 제대로 찾지 않았다 —
 *               11-24 감사: 소속 카드 27건 중 22건은 원장 사유에 소속 이야기가 아예 없었다).
 *   2. 교정 후속 — checked ∧ verdict corrected ∧ snapshot ∧ atRefresh null ∧ attempts<3, slug asc → refresh(2단 수렴 — 결정 6)
 *   3. 최초    — 서재 ≥ AUTHOR_ENTITY_MIN_PAPERS ∧ s2 ∧ snapshot ∧ checked null ∧ attempts<3, 편수 desc → slug asc → initial
 *   4. 지금 소속 다시 찾기 — 합쳐지지 않음 ∧ checked ∧ ¬ambiguous ∧ attempts<3 ∧ 요청 없음 ∧ 지금 소속이 awaiting ∧ 닫힘 없음 ∧ 그 확인(원장 행)이
 *               AFFILIATION_RECHECK_DAYS일 지남, 그 확인이 오래된 순 → slug asc → affiliation. 사람에게 묻는지(worth-asking)와 무관하다 — 기계는 다 본다.
 *               "모름으로 두기"로 닫힌 것은 다시 찾지 않는다(사람이 정했다).
 *   5. 내 서재에서 다시 쓰기(2026-11-27 — 사용자 "추천대로 1번으로 해줘") — 합쳐지지 않음 ∧ checked ∧ attempts<3 ∧ 서재 3편 이상 ∧ (마지막 LLM 검토 뒤
 *               서재 논문이 붙음(review-baseline newSinceReview — 개념 절 보강과 같은 차집합) ∨ 옛 프롬프트 버전 글이 글 규율을 어김(2026-12-02 —
 *               notes/prompts.ts libraryProseProblems · 다시 쓰면 지금 버전이 붙어 다시 뽑히지 않는다)) ∧ usage가 잠기지 않음, 새 논문이 많은 순 → slug asc → library
 *               (usage 절만 다시 쓰는 짧은 회차). 신원 판정과 무관하다 — usage는 서재 재료뿐이라 모호한 저자도 쓴다(apply ambiguous 갈래와 같은 계약).
 *               검토가 한 번도 없으면 아니다(첫 절은 최초·후속 버킷의 일). 잠긴 usage는 쓸 자리가 없어 빼지 않으면 매 회차 다시 뽑힌다.
 *               결정 5(LLM 프로필 갱신은 버튼만)를 이 절에 한해 바꾼 것 — 소개·링크·소속·신원은 여기서 건드리지 않는다.
 * 3편 도달 자동 편입 = 매 select의 카운트(별도 플래그 없음). 같은 저자가 여러 술어를 동시에 만족하면
 * 1회만(id dedup — 첫 등장 유지). `verify_attempts < 3`이 네 버킷 공통이라 3회차에서 기아가 끝난다(§4.7).
 * 시각(now)은 버킷 4의 날 셈에만 쓴다 — 원장 시각을 JS Date로 읽어 JS에서 비교한다(DB 시각 칸은 UTC 벽시계 · 문자열 시각 매개변수 비교 함정을 피한다).
 */
import { and, asc, desc, eq, isNotNull, isNull, lt, sql, type SQL } from "drizzle-orm";
import { AUTHOR_ENTITY_MIN_PAPERS, authors, paperAuthors } from "@/db/schema";
import type { Db } from "@/db/client";
import type { VerifierSelection } from "@/verify/verifier";
import { NOT_AMBIGUOUS } from "./identity-guards";
import { AUTHOR_VERIFY_MAX_ATTEMPTS } from "./attempts";
import { LATEST_CHECK_AWAITS, loadLatestAffiliationChecks, openAwaiting } from "./affiliation-review";
import { cmpStr } from "@/lib/cmp";
import { loadLibraryPaperIds, loadLlmReviewBaselines, newSinceReview } from "@/classify/review-baseline";
import { loadEntitySections } from "@/classify/entity-description";
import { libraryProseProblems } from "@/notes/prompts";
import { AUTHOR_PROFILE_VERSION } from "./prompt";

/** 재시도 상한(§4.7) — 정본은 attempts.ts(잎 모듈 — 그 머리주석). 옛 수입처를 위해 같은 이름으로 내보낸다. */
export { AUTHOR_VERIFY_MAX_ATTEMPTS };

/** 지금 소속이 사람 차례로 남은 저자를 검증기가 다시 찾는 간격(버킷 4 — 마지막 확인으로부터). */
export const AFFILIATION_RECHECK_DAYS = 30;
const DAY_MS = 86_400_000;

export type AuthorTarget = {
  authorId: string;
  slug: string;
  name: string;
  aliases: string[];
  s2AuthorId: string | null;
  /** initial = 신원·첫 프로필 · refresh = 프로필 갱신 · affiliation = 지금 소속만(§16.6) · library = 내 서재에서(usage)만(버킷 5). */
  mode: "initial" | "refresh" | "affiliation" | "library";
  /** 서재 논문 id(코드유닛 asc) — apply의 reviewedPaperIds·프롬프트 재료·겹침 계산의 원천. */
  libraryPaperIds: string[];
  libraryPaperCount: number;
  /** library만 — 지금 글이 글 규율을 어기는 곳(notes/prompts.ts libraryProseProblems · 옛 프롬프트 버전 글만). 있으면 짧은 회차가 no_change를 받지 않는다. */
  ruleProblems?: string[];
  snapshotPresent: boolean;
};

const cols = {
  id: authors.id, slug: authors.slug, name: authors.name, aliases: authors.aliases,
  s2AuthorId: authors.s2AuthorId, snapshotPresent: sql<boolean>`${authors.profileSnapshot} is not null`,
  requestedAt: authors.profileRefreshRequestedAt,
};
/** 서재 편수 — 상관 서브쿼리(paper_authors 카운트). 최초 버킷 술어·정렬 둘 다 이 식을 쓴다. */
const libraryCount = sql<number>`(select count(*) from ${paperAuthors} where ${paperAuthors.authorId} = ${authors.id})`;

/**
 * 버킷 5 후보(머리주석 5) — 마지막 LLM 검토 뒤 서재 논문이 붙은 저자, 새 논문이 많은 순 → slug asc. 차집합은 review-baseline 한 자리
 * (개념 절 보강 · 저자·기관 페이지의 "언제 기준" 줄과 같은 함수).
 */
async function libraryDue(db: Db, live: SQL, attemptsOk: SQL, ruleProblemsOf: Map<string, string[]>) {
  const rows = await db.select(cols).from(authors)
    .where(and(live, isNotNull(authors.identityCheckedAt), attemptsOk, sql`${libraryCount} >= ${AUTHOR_ENTITY_MIN_PAPERS}`));
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [papersOf, baselines, sections] = await Promise.all([
    loadLibraryPaperIds(db, "author", ids),
    loadLlmReviewBaselines(db, "author", ids),
    loadEntitySections(db, "author", ids),
  ]);
  const due = rows
    .map((row) => {
      const baseline = baselines.get(row.id);
      const fresh = baseline === undefined ? [] : newSinceReview(papersOf.get(row.id) ?? [], baseline.reviewedPaperIds);
      // 옛 프롬프트 버전으로 쓴 글이 글 규율을 어기면 새 논문이 없어도 한 번 다시 쓴다(2026-12-02 — 머리주석 5 · 실측 저자 81편).
      const usage = sections.get(row.id)?.usage;
      // 글을 만든 버전(절 행 — 검토 행이 아니다: 갱신 회차가 no_change로 넘긴 옛 글도 옛 버전으로 남아 잡힌다)이 지금 버전이 아니고 규율을 어기면.
      const ruleProblems = baseline !== undefined && usage != null && usage.passDVersion !== AUTHOR_PROFILE_VERSION ? libraryProseProblems(usage.text) : [];
      return { row, fresh: fresh.length, ruleProblems, locked: usage?.lockedAt != null };
    })
    .filter((x) => (x.fresh > 0 || x.ruleProblems.length > 0) && !x.locked)
    .sort((a, b) => b.fresh - a.fresh || cmpStr(a.row.slug, b.row.slug));
  for (const x of due) ruleProblemsOf.set(x.row.id, x.ruleProblems);
  return due.map((x) => x.row);
}

export async function selectAuthorTargets(db: Db, limit: number, now: Date = new Date()): Promise<VerifierSelection<AuthorTarget>> {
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
  // 버킷 4 후보 — 술어는 SQL(apply affiliation 가드와 같은 LATEST_CHECK_AWAITS), 날 셈은 아래 JS.
  const recheckRows = await db.select(cols).from(authors)
    .where(and(live, isNotNull(authors.identityCheckedAt), NOT_AMBIGUOUS, attemptsOk, isNull(authors.profileRefreshRequestedAt), LATEST_CHECK_AWAITS));

  // 지금 상태 행(버킷 1의 갈래 · 버킷 4의 마지막 확인 시각) — 한 쿼리.
  const latest = await loadLatestAffiliationChecks(db, [...refreshRows, ...recheckRows].map((r) => r.id));
  const openAt = (id: string): number | null => {
    const l = latest.get(id);
    return openAwaiting(l) != null ? l!.createdAt.getTime() : null;
  };
  const dueBefore = now.getTime() - AFFILIATION_RECHECK_DAYS * DAY_MS;
  const recheckDue = recheckRows
    .map((row) => ({ row, at: openAt(row.id) }))
    .filter((x): x is { row: (typeof recheckRows)[number]; at: number } => x.at != null && x.at <= dueBefore)
    .sort((a, b) => a.at - b.at || cmpStr(a.row.slug, b.row.slug))
    .map((x) => x.row);

  // 버킷 순서 그대로 잇고 id로 dedup(첫 등장 = 앞 버킷 우선). 버킷 1~3 안 정렬은 SQL orderBy에 맡긴다(1차 열쇠
  // requested asc·편수 desc, 2차 slug — slug는 kebab 소문자·숫자·'-'뿐이라 collation과 코드유닛이 갈리지 않는다).
  // byCodeUnit은 아래 libraryPaperIds(uuid) 정렬에만 쓴다(reviewedPaperIds 기준선의 결정론 — enrich-targets 관례).
  const seen = new Set<string>();
  const ordered: { row: (typeof refreshRows)[number]; mode: AuthorTarget["mode"] }[] = [];
  // 버킷 1의 갈래: 요청 하나 = 소속 먼저, 그다음 전체 갱신(2026-11-24 — 저자 페이지 [갱신]이 소속 확인만 하고 끝나지 않게). 열린 awaiting이
  // 요청보다 먼저 섰으면 그 요청의 소속 회차가 아직이다 → affiliation(요청은 내리지 않는다 — apply). 그 회차가 새 awaiting을 남겼거나(또 못 찾음)
  // 소속이 풀렸으면 → refresh(전체 갱신이 요청을 내린다). 요청마다 소속 회차는 한 번이다.
  const requestedAtOf = new Map(refreshRows.map((r) => [r.id, r.requestedAt?.getTime() ?? null]));
  const ruleProblemsOf = new Map<string, string[]>(); // library 버킷이 채운다 — 대상에 실어 프롬프트·파서가 읽는다
  const buckets: [typeof refreshRows, (id: string) => AuthorTarget["mode"]][] = [
    [refreshRows, (id) => {
      const open = openAt(id), req = requestedAtOf.get(id) ?? null;
      return open != null && (req == null || open < req) ? "affiliation" : "refresh";
    }],
    [followUpRows, () => "refresh"],
    [initialRows, () => "initial"],
    [recheckDue, () => "affiliation"],
    [await libraryDue(db, live, attemptsOk, ruleProblemsOf), () => "library"],
  ];
  for (const [rows, modeOf] of buckets) {
    for (const row of rows) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      ordered.push({ row, mode: modeOf(row.id) });
    }
  }
  const verifyAll = ordered.slice(0, Math.max(0, limit));

  // 서재 논문 id 동반(한 쿼리) — apply·프롬프트가 재조회 없이 쓴다. 재료는 library 선별·페이지 "언제 기준" 줄과 같은 함수(review-baseline).
  const papersOfTarget = await loadLibraryPaperIds(db, "author", verifyAll.map((x) => x.row.id));

  const verify: AuthorTarget[] = verifyAll.map(({ row, mode }) => {
    const libraryPaperIds = papersOfTarget.get(row.id) ?? [];
    return {
      authorId: row.id, slug: row.slug, name: row.name, aliases: row.aliases ?? [], s2AuthorId: row.s2AuthorId,
      mode, libraryPaperIds, libraryPaperCount: libraryPaperIds.length, snapshotPresent: row.snapshotPresent === true,
      ...(mode === "library" ? { ruleProblems: ruleProblemsOf.get(row.id) ?? [] } : {}),
    };
  });
  return { autoApprove: [], autoReject: [], verify };
}

/** /status "저자 검증 대기" 카드 재료(T8 소비) — select 순수 읽기 재사용(limit 무한). */
export async function countAuthorVerifyTargets(db: Db): Promise<number> {
  return (await selectAuthorTargets(db, Number.MAX_SAFE_INTEGER)).verify.length;
}
