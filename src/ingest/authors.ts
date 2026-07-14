import { and, eq, isNull, sql } from "drizzle-orm";
import { authors } from "@/db/schema";
import type { Db } from "@/db/client";

/** 저자 정체성 해소(§2.2): s2AuthorId 우선, 레거시 name-only 행 승격, 표기 변형은 aliases 축적.
 * 단일 워커 전제(레이스는 onConflict 재조회로 수렴). 반환: authors.id */
export async function resolveAuthor(
  db: Db,
  a: { name: string; authorId: string | null },
): Promise<string> {
  if (a.authorId) {
    const [byS2] = await db.select().from(authors).where(eq(authors.s2AuthorId, a.authorId));
    if (byS2) {
      if (byS2.name !== a.name && !byS2.aliases.includes(a.name)) {
        await db.update(authors).set({ aliases: [...byS2.aliases, a.name] }).where(eq(authors.id, byS2.id));
      }
      return byS2.id;
    }
    // 레거시 승격: 같은 이름·s2 미보유 행에 정체성 부여(기존 paper_authors 연결 보존)
    const [byName] = await db.select().from(authors)
      .where(and(eq(authors.name, a.name), isNull(authors.s2AuthorId)));
    if (byName) {
      await db.update(authors).set({ s2AuthorId: a.authorId }).where(eq(authors.id, byName.id));
      return byName.id;
    }
    const [ins] = await db.insert(authors).values({ name: a.name, s2AuthorId: a.authorId })
      .onConflictDoNothing({ target: authors.s2AuthorId }).returning();
    if (ins) return ins.id;
    const [again] = await db.select().from(authors).where(eq(authors.s2AuthorId, a.authorId));
    return again.id;
  }
  // authorId 없음: name 매칭 — 정체성(s2AuthorId) 보유 행 우선(동률이면 임의 1행).
  // Postgres DESC 기본값은 NULLS FIRST라 s2 미보유(null) 행이 앞서 정렬돼 정체성 행을
  // 놓친다 — 따라서 `nulls last`를 명시해 s2AuthorId 보유 행을 실제로 우선한다(§2.2).
  const candidates = await db.select().from(authors).where(eq(authors.name, a.name))
    .orderBy(sql`${authors.s2AuthorId} desc nulls last`);
  if (candidates[0]) return candidates[0].id;
  const [ins] = await db.insert(authors).values({ name: a.name }).returning();
  return ins.id;
}
