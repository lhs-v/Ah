/**
 * 저자 신원 흐름의 카드 데이터(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 author 행).
 *
 * 대상: identity_verdict = 'ambiguous' ∧ identity_checked_at NOT NULL(재검증 대기는 검증기 차례) — 대기 술어 AMBIGUOUS_AWAITING_USER
 * (identity-guards) 한 벌을 src/inbox/counts.ts와 같이 쓴다. 순서: 서재 편수 내림 → slug.
 * 카드 근거: 이름 · S2 id · 서재 논문 제목(최대 3 + 나머지 수) · 겹침 k/N · 최신 정체성 원장 사유 · S2 프로필 URL · 저자 페이지 주소.
 *   겹침은 저자 상세(lens-queries authorDetail)와 **같은 함수·같은 입력**이다 — computeOverlap(서재 논문 전량의 s2Id/arxivId,
 *   profile_snapshot). 스냅샷이 없으면 null(상세와 같다). 검증기 원장의 "겹침 k/N"과 카드의 숫자를 대조할 수 있어야 한다.
 *   서재 논문 순서도 상세의 타임라인과 같다(연도 오름 nulls last → 제목 오름).
 *   원장 사유는 검증기(actor llm) 행 중 최신 1행(created_at 내림 → id 내림 — 상세 원장 목록과 같은 정렬)의 reason — "왜 모호하다고
 *   봤나"가 근거라 사람 행(되돌리기 "사용자 되돌리기 #uuid"·지정·확인)의 사유는 싣지 않는다.
 * 질의는 묶어서 세 방(대상 저자 · 서재 논문 · 원장) — 저자마다 따로 읽지 않는다.
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { authorIdentityRevisions, authors, paperAuthors, papers } from "@/db/schema";
import { computeOverlap, type OverlapResult } from "@/verify/author/local-evidence";
import { AMBIGUOUS_AWAITING_USER } from "@/verify/author/identity-guards";
import { s2AuthorUrl } from "@/app/authors/author-labels";
import { ENTITY_HREF } from "@/lib/entity-href"; // 순수 경로 문법(entity-kind-ui는 렌더러를 끌고 온다)
import { cmpStr } from "@/lib/cmp";

/** 카드에 싣는 서재 논문 제목 수(스펙 §2 "제목 3편"). */
export const AUTHOR_CARD_TITLES = 3;

export type AuthorItem = {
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

  const items: AuthorItem[] = rows.map((a) => {
    const lib = libOf.get(a.id) ?? [];
    return {
      authorId: a.id, slug: a.slug, name: a.name, s2AuthorId: a.s2AuthorId,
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
