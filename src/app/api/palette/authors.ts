/**
 * ⌘K 팔레트 저자 항목(감사 B5 A111 — 플레이스홀더가 "논문·저자·…"를 약속하는데 저자 항목이 없었다).
 *   저자는 4천 명 규모라 1회 fetch 소스(route.ts GET 무인자)에 싣지 않고, 질의가 있을 때만 `GET /api/palette?q=`로
 *   **서버에서 찾는다**: 이름 또는 별칭(aliases jsonb의 텍스트) ILIKE 부분 일치 · 서재 논문이 1편 이상인 저자만
 *   (paper_authors 내부 조인 — 서재 밖 스냅샷 저자는 상세 페이지가 없다) · 서재 편수 내림 → 이름 오름 · 상위 limit명.
 *   화면 상한은 클라 capPerType(종류별 라운드로빈)이 다른 종류와 함께 다시 나눈다.
 *   2자 미만 질의는 빈 결과(한 글자 ILIKE는 사실상 전량이라 의미가 없다).
 * route.ts에서 뗀 이유는 institutions.ts와 같다(PGlite 테스트가 db를 주입해 부른다).
 */
import { asc, count, desc, eq, or, sql } from "drizzle-orm";
import { authors, paperAuthors } from "@/db/schema";
import type { Db } from "@/db/client";
import type { PaletteItem } from "./route";

export const AUTHOR_PALETTE_LIMIT = 8;

/** ILIKE 패턴 — 와일드카드(%·_)와 이스케이프 문자는 글자 그대로 찾는다. 이스케이프 문자는 `!`(쿼리의 ESCAPE '!')다 —
 *  기본 이스케이프(백슬래시)로는 "100%" 질의가 맞지 않았다(PGlite 실측, 파라미터 직렬화에서 두 겹이 되는 것으로 추정). */
export function ilikeContains(q: string): string {
  return `%${q.replace(/[!%_]/g, (c) => `!${c}`)}%`;
}

export async function authorPaletteItems(db: Db, q: string, limit = AUTHOR_PALETTE_LIMIT): Promise<PaletteItem[]> {
  const needle = q.trim();
  if (needle.length < 2) return [];
  const pat = ilikeContains(needle);
  const n = count(paperAuthors.paperId);
  const rows = await db
    .select({ slug: authors.slug, name: authors.name, aliases: authors.aliases, n })
    .from(authors)
    .innerJoin(paperAuthors, eq(paperAuthors.authorId, authors.id))
    .where(or(sql`${authors.name} ilike ${pat} escape '!'`, sql`${authors.aliases}::text ilike ${pat} escape '!'`))
    .groupBy(authors.id, authors.slug, authors.name, authors.aliases)
    .orderBy(desc(n), asc(authors.name))
    .limit(limit);
  return rows.map((r) => ({
    id: `author:${r.slug}`,
    type: "author" as const,
    label: r.name,
    sub: `저자 · ${Number(r.n)}편`,
    href: `/authors/${r.slug}`,
    title: r.name,
    alias: [r.slug, ...r.aliases].join(" "),
  }));
}
