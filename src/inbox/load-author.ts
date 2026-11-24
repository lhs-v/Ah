/**
 * 저자 신원 흐름의 카드 데이터(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 author 행).
 *
 * 대상: identity_verdict = 'ambiguous' ∧ identity_checked_at NOT NULL(재검증 대기는 검증기 차례) ∧ 사람에게 물을 만한 저자(src/authors/worth-asking.ts —
 * 팀 보고서를 뺀 서재 논문 3편 이상 · 2026-11-24) — 대기 술어 AMBIGUOUS_AWAITING_USER(identity-guards) 한 벌을 src/inbox/counts.ts와 같이 쓴다. 세 카드의
 * 술어가 모두 같은 잣대를 품는다(못 미친 것은 /status 한 줄 — 여기 오지 않는다). 순서: 서재 편수 내림 → slug.
 * 카드 근거: 이름 · S2 id · 서재 논문 제목(최대 3 + 나머지 수) · 겹침 k/N · 최신 정체성 원장 사유 · S2 프로필 URL · 저자 페이지 주소.
 *   겹침은 저자 상세(lens-queries authorDetail)와 **같은 함수·같은 입력**이다 — computeOverlap(서재 논문 전량의 s2Id/arxivId,
 *   profile_snapshot). 스냅샷이 없으면 null(상세와 같다). 검증기 원장의 "겹침 k/N"과 카드의 숫자를 대조할 수 있어야 한다.
 *   서재 논문 순서도 상세의 타임라인과 같다(연도 오름 nulls last → 제목 오름).
 *   원장 사유는 검증기(actor llm) 행 중 최신 1행(created_at 내림 → id 내림 — 상세 원장 목록과 같은 정렬)의 reason — "왜 모호하다고
 *   봤나"가 근거라 사람 행(되돌리기 "사용자 되돌리기 #uuid"·지정·확인)의 사유는 싣지 않는다.
 * 질의는 묶어서 세 방(대상 저자 · 서재 논문 · 원장) — 저자마다 따로 읽지 않는다.
 *
 * 둘째 카드 — 지금 소속(2026-11-16 사용자 "사람 판단은 인박스 한 곳" · 저자 스펙 §16.4): 검증기가 지금 소속을 출처로 확인하지 못한 저자(제안한 페이지를
 * 못 열었거나 문장이 없었다 · 출처 없던 옛 값을 거뒀다). 대기 술어 AFFILIATION_AWAITING_USER(verify/author/affiliation-review) 한 벌을 counts.ts와
 * 같이 쓰고(정체성 모호 술어와 겹치지 않는다 — 모호면 소속 카드가 아니다), 근거는 그 원장 행(loadLatestAffiliationChecks — 술어와 같은 정렬):
 * 사유 · 검증기 제안(이름·페이지·문장·날짜 — 규칙에 걸려 남긴 제안은 빈 칸이 있을 수 있다, 2026-11-24) · 이전 값 · 시도한 달 · 지금 값. 순서: 신원 카드 뒤,
 * 서재 편수 내림 → slug.
 *
 * 셋째 카드 — 같은 사람일 수 있는 두 저자(2026-11-18 · 저자 스펙 §17.4): 결정론 규칙이 근거는 있으나 스스로 합치지 않은 쌍(카드 표 author_merge_candidates).
 * 대기 술어 PAIR_AWAITING_USER(authors/pair-awaiting) 한 벌을 counts.ts와 같이 쓴다. 근거는 그 행의 evidence(규칙이 본 것 그대로)와 두 저자의
 * 서재 논문(제목 3 + 나머지 수 · 해). 순서: 소속 카드 뒤, 근거가 센 쌍 먼저(comparePairStrength — 2026-11-18 2단계: 엇갈림 없음 → 규칙 조각 수 →
 * 이름 꼴 → 흔하지 않은 이름 → 가까운 함께 쓴 사람 → 같은 기관 → 큰 보고서 겹침 → 같은 조직 → 이름). 순서만 바꾼다 — 술어는 수와 카드가 한 벌 그대로.
 */
import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { authorIdentityRevisions, authorMergeCandidates, authors, paperAuthors, papers } from "@/db/schema";
import { PAIR_AWAITING_USER } from "@/authors/pair-awaiting";
import type { DuplicateEvidence } from "@/authors/duplicates";
import type { NameMatch } from "@/authors/names";
import { yearOf } from "@/lib/year";
import { computeOverlap, type OverlapResult } from "@/verify/author/local-evidence";
import { AMBIGUOUS_AWAITING_USER } from "@/verify/author/identity-guards";
import { AFFILIATION_AWAITING_USER, loadLatestAffiliationChecks, openAwaiting } from "@/verify/author/affiliation-review";
import type { AffiliationProposal } from "@/verify/author/affiliation-source";
import { s2AuthorUrl } from "@/app/authors/author-labels";
import { ENTITY_HREF } from "@/lib/entity-href"; // 순수 경로 문법(entity-kind-ui는 렌더러를 끌고 온다)
import { cmpStr } from "@/lib/cmp";
import { fmtYmd } from "@/app/format-time";

/** 카드에 싣는 서재 논문 제목 수(스펙 §2 "제목 3편"). */
export const AUTHOR_CARD_TITLES = 3;

/** 저자 흐름 카드 — 신원(이 S2 프로필이 이 저자인가) · 지금 소속(출처로 확인하지 못함) · 같은 사람일 수 있는 두 저자. */
export type AuthorItem = AuthorIdentityItem | AuthorAffiliationItem | AuthorPairItem;

/** 두 저자 카드의 한쪽 — 서재 논문은 상세 타임라인과 같은 순(연도 오름 nulls last → 제목). years = 서재 논문의 첫 해–마지막 해. */
export type AuthorPairSide = {
  authorId: string; slug: string; name: string; pageHref: string;
  libraryCount: number; paperTitles: string[]; morePapers: number; years: string | null;
};

export type AuthorPairItem = {
  kind: "pair";
  /** 합치면 남을 저자(규칙의 정본 순서) · 합쳐질 저자 */
  canonical: AuthorPairSide;
  absorbed: AuthorPairSide;
  match: NameMatch;
  closeCoauthors: number;
  closeCoauthorNames: string[];
  reportCoauthors: number;
  sameInstitution: { name: string; years: [number, number] }[];
  sameOrg: boolean;
  conflict: boolean;
  common: boolean;
  /** 규칙 조각 수(close2 · close1_inst · exact_inst · org — 자동으로 합칠 때 세는 근거 단위 · duplicates.ts) */
  pieces: number;
};

/** 이름 꼴의 세기 — 같음 → 가운데 이름만 다름 → 머리글자 → 앞부분(서로 다른 사람이 대부분 — 저자 스펙 §17.4 보정). */
const MATCH_RANK: Record<NameMatch, number> = { exact: 0, middle: 1, initial: 2, prefix: 3 };

/**
 * "이 두 저자는 같은 사람인가?" 카드 순서 — 근거가 센 쌍 먼저(2026-11-18 2단계 · 사람이 쉬운 판단부터 내리게):
 *   ① 엇갈림 없음(같은 무렵 서로 다른 기관 — 다른 사람이라는 근거라 뒤로) ② 규칙 조각 수 많은 순(자동 합치기가 세는 근거 단위)
 *   ③ 이름 꼴(같음 → 가운데 이름 → 머리글자 → 앞부분) ④ 흔하지 않은 이름 ⑤ 가까운 함께 쓴 사람 많은 순 ⑥ 같은 기관 많은 순
 *   ⑦ 큰 보고서를 거친 함께 쓴 사람 많은 순 ⑧ 같은 조직 → 이름(남을 저자 · 합쳐질 저자 slug — 코드유닛).
 * 대기 술어(PAIR_AWAITING_USER)는 그대로다 — 수(counts.ts)와 카드가 같은 술어를 쓰고 순서만 여기서 정한다.
 */
export function comparePairStrength(
  x: Pick<AuthorPairItem, "conflict" | "pieces" | "match" | "common" | "closeCoauthors" | "sameInstitution" | "reportCoauthors" | "sameOrg" | "canonical" | "absorbed">,
  y: Pick<AuthorPairItem, "conflict" | "pieces" | "match" | "common" | "closeCoauthors" | "sameInstitution" | "reportCoauthors" | "sameOrg" | "canonical" | "absorbed">,
): number {
  return Number(x.conflict) - Number(y.conflict)
    || y.pieces - x.pieces
    || MATCH_RANK[x.match] - MATCH_RANK[y.match]
    || Number(x.common) - Number(y.common)
    || y.closeCoauthors - x.closeCoauthors
    || y.sameInstitution.length - x.sameInstitution.length
    || y.reportCoauthors - x.reportCoauthors
    || Number(y.sameOrg) - Number(x.sameOrg)
    || cmpStr(x.canonical.name, y.canonical.name) || cmpStr(x.absorbed.slug, y.absorbed.slug);
}

export type AuthorAffiliationItem = {
  kind: "affiliation";
  authorId: string;
  slug: string;
  name: string;
  pageHref: string;
  libraryCount: number;
  /** 지금 값(authors.current_affiliation) — 거뒀으면 null. */
  current: string | null;
  /** 확인하지 못한 까닭(사람 말). */
  reason: string;
  /** 검증기가 낸 제안(이름·페이지·문장·날짜) — 없으면 null. */
  proposed: AffiliationProposal | null;
  /** 그 확인 직전 값. */
  previous: string | null;
  /** 시도한 때(ISO)와 그 달("2026년 11월" — 서버 로컬 시각). */
  at: string;
  atMonth: string | null;
};

export type AuthorIdentityItem = {
  kind: "identity";
  authorId: string;
  slug: string;
  name: string;
  s2AuthorId: string | null;
  /** S2 프로필(지금 S2 id에서 결정론 조립 — author-labels s2AuthorUrl). id가 없으면 null. */
  s2Url: string | null;
  /** 저자 페이지(정체성 블록 = 기록 화면). */
  pageHref: string;
  /** 서재 편수(paper_authors 행 수). */
  libraryCount: number;
  /** 서재 논문 제목 최대 AUTHOR_CARD_TITLES(상세 타임라인 순). */
  paperTitles: string[];
  /** 위에 싣지 않은 나머지 편수. */
  morePapers: number;
  /** computeOverlap — 스냅샷이 없으면 null. */
  overlap: OverlapResult | null;
  /** 최신 정체성 원장 행의 사유(원장이 없거나 사유가 비면 null). */
  reason: string | null;
  /** 스냅샷 유무 — 재검증 응답 문구(author-labels reverifyMessage) 재료. */
  snapshotPresent: boolean;
};

export async function loadAuthorDeck(db: Db): Promise<AuthorItem[]> {
  return [...await loadIdentityCards(db), ...await loadAffiliationCards(db), ...await loadPairCards(db)];
}

async function loadPairCards(db: Db): Promise<AuthorPairItem[]> {
  const rows = await db.select().from(authorMergeCandidates).where(PAIR_AWAITING_USER);
  if (rows.length === 0) return [];
  const ids = [...new Set(rows.flatMap((r) => [r.canonicalId, r.absorbedId]))];
  const people = new Map((await db.select({ id: authors.id, slug: authors.slug, name: authors.name }).from(authors)
    .where(inArray(authors.id, ids))).map((a) => [a.id, a] as const));
  const lib = await db.select({ authorId: paperAuthors.authorId, title: papers.title, publicationDate: papers.publicationDate })
    .from(paperAuthors).innerJoin(papers, eq(papers.id, paperAuthors.paperId))
    .where(inArray(paperAuthors.authorId, ids))
    .orderBy(sql`${papers.publicationDate} ASC NULLS LAST`, asc(papers.title));
  const libOf = new Map<string, typeof lib>();
  for (const l of lib) libOf.set(l.authorId, [...(libOf.get(l.authorId) ?? []), l]);
  const side = (id: string): AuthorPairSide | null => {
    const a = people.get(id);
    if (!a) return null;
    const ps = libOf.get(id) ?? [];
    const years = ps.map((p) => yearOf(p.publicationDate)).filter((y): y is number => y != null);
    const span = years.length === 0 ? null : Math.min(...years) === Math.max(...years) ? `${years[0]}` : `${Math.min(...years)}–${Math.max(...years)}`;
    return {
      authorId: a.id, slug: a.slug, name: a.name, pageHref: ENTITY_HREF.author(a.slug), libraryCount: ps.length,
      paperTitles: ps.slice(0, AUTHOR_CARD_TITLES).map((p) => p.title ?? "(제목 없음)"), morePapers: Math.max(0, ps.length - AUTHOR_CARD_TITLES), years: span,
    };
  };
  const items: AuthorPairItem[] = [];
  for (const r of rows) {
    const canonical = side(r.canonicalId);
    const absorbed = side(r.absorbedId);
    if (!canonical || !absorbed) continue;
    const e = r.evidence as Partial<DuplicateEvidence>;
    items.push({
      kind: "pair", canonical, absorbed, match: e.match ?? "exact",
      closeCoauthors: e.closeCoauthors ?? 0, closeCoauthorNames: e.closeCoauthorNames ?? [], reportCoauthors: e.reportCoauthors ?? 0,
      sameInstitution: e.sameInstitution ?? [], sameOrg: e.sameOrg ?? false, conflict: e.conflict ?? false, common: e.common?.common ?? false,
      pieces: e.pieces?.length ?? 0,
    });
  }
  return items.sort(comparePairStrength);
}

/** "2026년 11월"(서버 로컬 — 사용자 PC). 못 읽으면 null. */
function monthOf(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const [y, m] = fmtYmd(d).split("-");
  return `${y}년 ${Number(m)}월`;
}

async function loadAffiliationCards(db: Db): Promise<AuthorAffiliationItem[]> {
  const rows = await db
    .select({ id: authors.id, slug: authors.slug, name: authors.name, current: authors.currentAffiliation })
    .from(authors)
    .where(AFFILIATION_AWAITING_USER);
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const checks = await loadLatestAffiliationChecks(db, ids);
  const libRows = await db.select({ authorId: paperAuthors.authorId, n: count() }).from(paperAuthors)
    .where(inArray(paperAuthors.authorId, ids)).groupBy(paperAuthors.authorId);
  const libOf = new Map(libRows.map((r) => [r.authorId, Number(r.n)]));
  // 술어가 고른 저자는 다 싣는다(수와 카드가 같은 집합 — 근거를 못 읽는 경쟁 창이면 빈 근거로).
  const items: AuthorAffiliationItem[] = rows.map((a) => {
    const w = openAwaiting(checks.get(a.id));
    const at = w?.at ?? checks.get(a.id)?.createdAt.toISOString() ?? "";
    return {
      kind: "affiliation", authorId: a.id, slug: a.slug, name: a.name, pageHref: ENTITY_HREF.author(a.slug),
      libraryCount: libOf.get(a.id) ?? 0, current: a.current,
      reason: w?.reason ?? "", proposed: w?.proposed ?? null, previous: w?.previous ?? null,
      at, atMonth: at ? monthOf(at) : null,
    };
  });
  return items.sort((x, y) => y.libraryCount - x.libraryCount || cmpStr(x.slug, y.slug));
}

async function loadIdentityCards(db: Db): Promise<AuthorIdentityItem[]> {
  const rows = await db
    .select({
      id: authors.id, slug: authors.slug, name: authors.name, s2AuthorId: authors.s2AuthorId,
      snapshot: authors.profileSnapshot,
    })
    .from(authors)
    .where(AMBIGUOUS_AWAITING_USER);
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  const libRows = await db
    .select({ authorId: paperAuthors.authorId, title: papers.title, s2Id: papers.s2Id, arxivId: papers.arxivId })
    .from(paperAuthors)
    .innerJoin(papers, eq(papers.id, paperAuthors.paperId))
    .where(inArray(paperAuthors.authorId, ids))
    .orderBy(sql`${papers.publicationDate} ASC NULLS LAST`, asc(papers.title));
  const libOf = new Map<string, typeof libRows>();
  for (const l of libRows) {
    const arr = libOf.get(l.authorId) ?? [];
    arr.push(l);
    libOf.set(l.authorId, arr);
  }

  const revRows = await db
    .select({ authorId: authorIdentityRevisions.authorId, reason: authorIdentityRevisions.reason })
    .from(authorIdentityRevisions)
    .where(and(inArray(authorIdentityRevisions.authorId, ids), eq(authorIdentityRevisions.actor, "llm")))
    .orderBy(desc(authorIdentityRevisions.createdAt), desc(authorIdentityRevisions.id));
  const reasonOf = new Map<string, string | null>();
  for (const r of revRows) if (!reasonOf.has(r.authorId)) reasonOf.set(r.authorId, r.reason);

  const items: AuthorIdentityItem[] = rows.map((a) => {
    const lib = libOf.get(a.id) ?? [];
    return {
      kind: "identity", authorId: a.id, slug: a.slug, name: a.name, s2AuthorId: a.s2AuthorId,
      s2Url: a.s2AuthorId ? s2AuthorUrl(a.s2AuthorId) : null,
      pageHref: ENTITY_HREF.author(a.slug),
      libraryCount: lib.length,
      paperTitles: lib.slice(0, AUTHOR_CARD_TITLES).map((l) => l.title ?? "(제목 없음)"),
      morePapers: Math.max(0, lib.length - AUTHOR_CARD_TITLES),
      overlap: a.snapshot == null ? null : computeOverlap(lib.map((l) => ({ s2Id: l.s2Id, arxivId: l.arxivId })), a.snapshot),
      reason: reasonOf.get(a.id) ?? null,
      snapshotPresent: a.snapshot != null,
    };
  });
  return items.sort((x, y) => y.libraryCount - x.libraryCount || cmpStr(x.slug, y.slug));
}
