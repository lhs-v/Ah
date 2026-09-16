import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { authorSlug, resolveAuthor } from "@/ingest/authors";
import { authors } from "@/db/schema";

describe("resolveAuthor — s2AuthorId 정체성 해소 (§2.2)", () => {
  it("authorId 최초 등장은 신규 행", async () => {
    const db = await createTestDb();
    const id = await resolveAuthor(db, { name: "Ilya Sutskever", authorId: "1701686" });
    const [a] = await db.select().from(authors).where(eq(authors.id, id));
    expect(a.s2AuthorId).toBe("1701686");
  });
  it("같은 authorId·다른 표기는 같은 행 + aliases 축적 (분열 해소)", async () => {
    const db = await createTestDb();
    const id1 = await resolveAuthor(db, { name: "Ilya Sutskever", authorId: "1701686" });
    const id2 = await resolveAuthor(db, { name: "I. Sutskever", authorId: "1701686" });
    expect(id2).toBe(id1);
    const [a] = await db.select().from(authors).where(eq(authors.id, id1));
    expect(a.aliases).toContain("I. Sutskever");
  });
  it("기존 name-only 행은 authorId 도착 시 승격(새 행 아님)", async () => {
    const db = await createTestDb();
    const [legacy] = await db.insert(authors).values({ name: "Ashish Vaswani", slug: "ashish-vaswani" }).returning();
    const id = await resolveAuthor(db, { name: "Ashish Vaswani", authorId: "1741101" });
    expect(id).toBe(legacy.id);
    const [a] = await db.select().from(authors).where(eq(authors.id, legacy.id));
    expect(a.s2AuthorId).toBe("1741101");
  });
  it("authorId 없으면 name 매칭(s2 보유 행 우선), 없으면 신규", async () => {
    const db = await createTestDb();
    await db.insert(authors).values({ name: "Kim", s2AuthorId: "9", slug: "kim" });
    await db.insert(authors).values({ name: "Kim", slug: "kim-2" });
    const id = await resolveAuthor(db, { name: "Kim", authorId: null });
    const [a] = await db.select().from(authors).where(eq(authors.id, id));
    expect(a.s2AuthorId).toBe("9"); // 정체성 있는 행 우선
  });
});

// ── 저자 사이클 §3.1 — slug: 순수 함수 + 신규 행 부여(insert 2곳) ──────────────────────────────
describe("authorSlug — kebab(name)·빈 base 폴백(순수)", () => {
  const id = "0123abcd-0000-4000-8000-000000000000";
  it("소문자·비영숫자 연속→'-'·양끝 trim", () => {
    expect(authorSlug("Ilya Sutskever", id)).toBe("ilya-sutskever");
    expect(authorSlug("Aur'elien Rodriguez", id)).toBe("aur-elien-rodriguez"); // 인코딩 잔재(§2)도 한 '-'
    expect(authorSlug("  K. Simonyan ", id)).toBe("k-simonyan");
    expect(authorSlug("Kim", id)).toBe("kim");
  });
  it("영숫자가 하나도 없으면 author-<id 앞 8자>", () => {
    expect(authorSlug("张伟", id)).toBe("author-0123abcd");
    expect(authorSlug("---", id)).toBe("author-0123abcd");
  });
});

describe("resolveAuthor — 신규 행은 slug를 갖고 태어난다(insert 2곳)", () => {
  it("s2 경로·name-only 경로 둘 다 kebab slug", async () => {
    const db = await createTestDb();
    const id1 = await resolveAuthor(db, { name: "Ilya Sutskever", authorId: "1701686" });
    const id2 = await resolveAuthor(db, { name: "Oriol Vinyals", authorId: null });
    const rows = await db.select({ id: authors.id, slug: authors.slug }).from(authors);
    expect(rows.find((r) => r.id === id1)?.slug).toBe("ilya-sutskever");
    expect(rows.find((r) => r.id === id2)?.slug).toBe("oriol-vinyals");
  });
  it("동명 신규 저자(다른 S2 id)는 base 점유 시 -<id8> 접미 — 같은 행으로 접히지도, UNIQUE에 걸리지도 않는다", async () => {
    const db = await createTestDb();
    const a = await resolveAuthor(db, { name: "Wei Zhang", authorId: "1" });
    const b = await resolveAuthor(db, { name: "Wei Zhang", authorId: "2" });
    expect(a).not.toBe(b);
    const rows = await db.select({ id: authors.id, slug: authors.slug }).from(authors);
    expect(rows.find((r) => r.id === a)?.slug).toBe("wei-zhang");
    expect(rows.find((r) => r.id === b)?.slug).toBe(`wei-zhang-${b.slice(0, 8)}`);
  });
});

// 0045의 백필 문장을 파일에서 꺼내 PGlite에 그대로 돌린다 — 실DB 4,050행에 한 번 적용되는 SQL의 유일한
// 테스트이자, authorSlug()와 "같은 규칙"이라는 주장의 실측이다(둘이 갈리면 백필 행과 신규 행의 slug 문법이 다르다).
describe("0045 slug 백필 SQL — authorSlug()와 같은 문법", () => {
  it("kebab · 충돌 -2 · 빈 base author-<id8> · 접미 전 base가 authorSlug()와 일치", async () => {
    const db = await createTestDb();
    const dir = path.join(process.cwd(), "drizzle");
    const file = fs.readdirSync(dir).find((f) => f.startsWith("0045_") && f.endsWith(".sql"));
    expect(file).toBeDefined();
    const stmt = fs.readFileSync(path.join(dir, file!), "utf8")
      .split("--> statement-breakpoint").find((s) => s.includes("WITH base AS"));
    expect(stmt).toBeDefined();

    const K1 = "00000000-0000-4000-8000-000000000001";
    const K2 = "00000000-0000-4000-8000-000000000002";
    const A = "00000000-0000-4000-8000-000000000003";
    const Z = "0123abcd-0000-4000-8000-000000000004";
    await db.insert(authors).values([
      { id: K1, name: "Kim", slug: "tmp-1" },
      { id: K2, name: "Kim", slug: "tmp-2" },
      { id: A, name: "Aur'elien Rodriguez", slug: "tmp-3" },
      { id: Z, name: "张伟", slug: "tmp-4" },
    ]);
    await db.execute(sql.raw(stmt!));

    const rows = await db.select({ id: authors.id, name: authors.name, slug: authors.slug })
      .from(authors).orderBy(authors.id);
    expect(rows.map((r) => r.slug)).toEqual(["kim", "kim-2", "aur-elien-rodriguez", "author-0123abcd"]);
    for (const r of rows) expect(r.slug.startsWith(authorSlug(r.name, r.id))).toBe(true);
  });
});
