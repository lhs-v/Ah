/**
 * 지도 논문 카드의 정체 — 요약 · 저자 · 기관(지도 UX 스펙 §15 · 2026-11-26 사용자 "논문 요약·어떤 기관·어떤 저자인지를 UX 해치지 않고 파편화하지
 * 않으면서 — 지금은 수치만 보인다"). 별을 고를 때 한 번 읽는다(GET /api/papers/[id]/identity — 지도 전체 응답은 늘리지 않는다).
 * 재료는 모두 이미 있는 한 규칙이다:
 *   요약 = paperTeaserOf — 정리 노트 리드 요약 첫 문단(spotlight summaryLeadsOf: 홈 스포트라이트·추천과 같은 셈 — 근거 부족 요약 제외) → S2 TL;DR →
 *          초록. 노트 요약이 우선인 것은 논문 페이지 머리와 같다(TL;DR 상자는 노트 요약이 없을 때만).
 *   저자 = 저자 순서(paper_authors.position) — CARD_AUTHORS_ALL명 이하면 모두, 넘으면 앞 CARD_AUTHORS_HEAD명 + 끝 저자 + 전체 수(문헌 지도 도구·
 *          Semantic Scholar 관례 "첫 … 끝" — 끝 저자는 분야에 따라 책임 저자다 · 지도 UX 스펙 §15 근거 R1·R2·R5). 이름이 저자 페이지 링크.
 *   기관 = institutions/display.ts 한 줄(names·slugs — 지도 메타·서재·팔레트와 같은 순서와 접기).
 */
import { asc, eq } from "drizzle-orm";
import { authors, paperAuthors, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { summaryLeadsOf } from "@/spotlight/collectors/reading";
import { loadPaperOrgs } from "@/institutions/display";

/** 이 수 이하면 저자를 모두 적는다 · 넘으면 앞 CARD_AUTHORS_HEAD명 … 끝 저자 · 저자 N명. */
export const CARD_AUTHORS_ALL = 3;
export const CARD_AUTHORS_HEAD = 2;

export type PaperTeaser = { text: string; source: "note" | "tldr" | "abstract" };
export type PaperCardIdentity = {
  teaser: PaperTeaser | null;
  /** 앞 저자(셋 이하면 모두) */
  authors: { name: string; slug: string }[];
  /** 끝 저자 — 넷 이상일 때만(아니면 null) */
  lastAuthor: { name: string; slug: string } | null;
  authorCount: number;
  institutions: { name: string; slug: string | null }[];
};

const plain = (s: string | null | undefined): string => (s ?? "").replace(/\s+/g, " ").trim();

/** 요약 한 사슬 — 노트 리드 요약(평문 첫 문단) → TL;DR → 초록. 셋 다 비면 null. */
export function paperTeaserOf(input: { noteLead: string | null; tldr: string | null; abstract: string | null }): PaperTeaser | null {
  const chain: [string | null, PaperTeaser["source"]][] = [[input.noteLead, "note"], [input.tldr, "tldr"], [input.abstract, "abstract"]];
  for (const [raw, source] of chain) {
    const text = plain(raw);
    if (text !== "") return { text, source };
  }
  return null;
}

/** 논문 하나의 카드 정체 — 없는 논문이면 null. */
export async function loadPaperCardIdentity(db: Db, paperId: string): Promise<PaperCardIdentity | null> {
  if (!/^[0-9a-f-]{36}$/i.test(paperId)) return null;
  const [p] = await db.select({ tldr: papers.tldr, abstract: papers.abstract }).from(papers).where(eq(papers.id, paperId));
  if (!p) return null;
  const [leads, authorRows, orgs] = await Promise.all([
    summaryLeadsOf(db, [paperId]),
    db.select({ name: authors.name, slug: authors.slug }).from(paperAuthors).innerJoin(authors, eq(authors.id, paperAuthors.authorId))
      .where(eq(paperAuthors.paperId, paperId)).orderBy(asc(paperAuthors.position), asc(authors.slug)),
    loadPaperOrgs(db, [paperId]),
  ]);
  const o = orgs.get(paperId);
  return {
    teaser: paperTeaserOf({ noteLead: leads.get(paperId) ?? null, tldr: p.tldr, abstract: p.abstract }),
    authors: authorRows.length <= CARD_AUTHORS_ALL ? authorRows : authorRows.slice(0, CARD_AUTHORS_HEAD),
    lastAuthor: authorRows.length <= CARD_AUTHORS_ALL ? null : authorRows[authorRows.length - 1],
    authorCount: authorRows.length,
    institutions: (o?.names ?? []).map((name, i) => ({ name, slug: o?.slugs[i] ?? null })),
  };
}
