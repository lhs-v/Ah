/**
 * 저자의 다른 표기 — authors.aliases(파생 캐시)의 **유일한 쓰기**와 저자 페이지 한 줄의 재료(저자 스펙 §17.3 · 2026-11-18).
 * 사용자 11-18: 다르게 적힌 이름을 함께 두되 "단순 덧붙이는 것이 아니라" — 표기마다 출처가 있어야 한다. 원천 넷:
 *   ① 논문 행의 이름 — paper_authors.listed_name(그 논문의 저자 목록이 그 자리에 적은 이름 · 저자 행 교체가 넣을 때마다 쓴다)
 *   ② 합쳐진 행 — 이 저자로 합쳐진 행(authors.merged_into_id)의 이름과 그 행의 캐시(그 행으로 합쳐진 행까지 이어진다)
 *   ③ 정체성 층 — authors.identity_aliases(검증기의 이름 정규화가 남긴 옛 이름 · 검증기가 낸 다른 이름 · 사람 되돌리기 — 원장이 before/after로 남긴다)
 *   ④ 0076 이전 값 — authors.legacy_aliases(어느 논문의 표기인지 모르는 옛 값 · 얼린 값). 이 저자의 논문 행 중 이름이 아직 없는 것이 남은
 *      동안만 든다(합쳐진 행의 옛 값도 같은 조건) — 다음 수확이 이름을 채우면 그 논문의 표기는 ①이 대신한다.
 * 자기 이름(name)·빈 값은 뺀다 · 글자 그대로 같은 것만 하나로 친다(대소문자·발음 기호가 다르면 다른 표기다) · 순서는 코드유닛 순(collate "C").
 * 부르는 곳: 저자 행 교체(replacePaperAuthors — 그 논문의 저자 전부) · 합치기·되돌리기(src/authors/merge.ts — 합쳐질 행 먼저, 정본 뒤) ·
 * 검증기 apply·정체성 되돌리기(이름·정체성 층을 바꾼 뒤). 합쳐진 행의 캐시가 정본 캐시의 재료라 그 순서를 지킨다.
 */
import { and, asc, count, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { authors, paperAuthors } from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";

/** 한 문장에 넘기는 저자 id 수(바인드 인자 상한보다 넉넉히 작게). */
const CHUNK = 5000;

/** 원천 넷에서 다른 표기 목록을 다시 맞춘다(머리주석) — 한 문장(묶음마다). */
export async function refreshAuthorAliases(db: Db, authorIds: readonly string[]): Promise<void> {
  const ids = [...new Set(authorIds)];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const unnamed = sql`exists (select 1 from paper_authors pu where pu.author_id = ${authors.id} and pu.listed_name is null)`;
    await db.update(authors).set({
      aliases: sql`coalesce((
        select jsonb_agg(s.n order by s.n collate "C") from (
          select btrim(pa.listed_name) as n from paper_authors pa where pa.author_id = ${authors.id} and pa.listed_name is not null
          union select jsonb_array_elements_text(${authors.identityAliases})
          union select jsonb_array_elements_text(${authors.legacyAliases}) where ${unnamed}
          union select m.name from authors m where m.merged_into_id = ${authors.id}
          union select jsonb_array_elements_text(m.aliases) from authors m where m.merged_into_id = ${authors.id}
          union select jsonb_array_elements_text(m.legacy_aliases) from authors m where m.merged_into_id = ${authors.id} and ${unnamed}
        ) s where s.n <> '' and s.n <> ${authors.name}
      ), '[]'::jsonb)`,
    }).where(inArray(authors.id, chunk));
  }
}

/** 저자 페이지 머리 한 줄의 표기 하나 — papers = 이 저자의 서재 논문 중 그 이름으로 적힌 편수(0 = 논문 행에서 보지 못한 표기). */
export type AuthorVariant = { name: string; papers: number };

/** 다른 표기와 편수 — 캐시 목록 그대로에 편수를 붙인다. 순서: 편수 내림 → 코드유닛 순. */
export async function loadAuthorVariants(db: Db, authorId: string): Promise<AuthorVariant[]> {
  const [row] = await db.select({ aliases: authors.aliases }).from(authors).where(eq(authors.id, authorId)).limit(1);
  if (!row || row.aliases.length === 0) return [];
  const counts = await db.select({ name: paperAuthors.listedName, n: count() }).from(paperAuthors)
    .where(and(eq(paperAuthors.authorId, authorId), isNotNull(paperAuthors.listedName)))
    .groupBy(paperAuthors.listedName)
    .orderBy(asc(paperAuthors.listedName));
  const byName = new Map(counts.map((c) => [c.name?.trim() ?? "", Number(c.n)] as const));
  return row.aliases
    .map((name) => ({ name, papers: byName.get(name) ?? 0 }))
    .sort((a, b) => b.papers - a.papers || cmpStr(a.name, b.name));
}

/** 머리 한 줄 — "다른 표기: A. Askell (논문 1편) · Jeff Dean". 표기가 없으면 null. 화면 말 정본(기관 스펙 §17.1 용어집). */
export function variantsLine(variants: readonly AuthorVariant[]): string | null {
  if (variants.length === 0) return null;
  return `다른 표기: ${variants.map((v) => (v.papers > 0 ? `${v.name} (논문 ${v.papers}편)` : v.name)).join(" · ")}`;
}
