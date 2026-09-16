import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { authors } from "@/db/schema";
import type { Db } from "@/db/client";

/**
 * 저자 slug(저자 사이클 §3.1) — kebab(name): 소문자 → 비영숫자 연속을 `-`로 → 양끝 `-` trim. 빈 base(비라틴
 * 표기 등)는 `author-` + id 앞 8자. drizzle/0045의 백필 SQL과 **같은 규칙**(regexp_replace(lower(name),
 * '[^a-z0-9]+','-') + btrim '-')이라 백필 행과 신규 행이 한 문법을 쓴다(계약 테스트: tests/ingest/authors.test.ts
 * "0045 slug 백필 SQL"). 생성 후 불변 — 표시명 정규화(V 검증기)가 slug를 바꾸지 않는다.
 * 순수 함수: 충돌 해소는 여기 없다(newAuthorValues가 담당).
 */
export function authorSlug(name: string, id: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return base === "" ? `author-${id.slice(0, 8)}` : base;
}

/**
 * 신규 저자 행의 값 — id를 먼저 뽑아 slug를 같은 값으로 만든다(slug NOT NULL UNIQUE). 동명 신규 저자(다른
 * S2 id — 백필의 `-2` 접미와 달리 여기선 row_number가 없다)는 base가 이미 점유됐을 때만 `-<id8>` 접미 —
 * id 접미는 유일하므로 재시도 루프가 없다. 단일 워커 전제(§2.2 — 레이스는 s2 경로의 onConflict 재조회로 수렴).
 */
async function newAuthorValues(db: Db, name: string): Promise<{ id: string; name: string; slug: string }> {
  const id = randomUUID();
  const base = authorSlug(name, id);
  const [taken] = await db.select({ id: authors.id }).from(authors).where(eq(authors.slug, base));
  return { id, name, slug: taken ? `${base}-${id.slice(0, 8)}` : base };
}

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
    const [ins] = await db.insert(authors)
      .values({ ...(await newAuthorValues(db, a.name)), s2AuthorId: a.authorId })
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
  const [ins] = await db.insert(authors).values(await newAuthorValues(db, a.name)).returning();
  return ins.id;
}
