import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { authorSlug, resolveAuthor } from "@/ingest/authors";
import { replacePaperAuthors } from "@/ingest/paper-authors";
import { authors, paperAuthors } from "@/db/schema";
import { seedPaper } from "../institutions/fixture";

describe("resolveAuthor — s2AuthorId 정체성 해소 (§2.2)", () => {
  it("authorId 최초 등장은 신규 행", async () => {
    const db = await createTestDb();
    const id = await resolveAuthor(db, { name: "Ilya Sutskever", authorId: "1701686" });
    const [a] = await db.select().from(authors).where(eq(authors.id, id));
    expect(a.s2AuthorId).toBe("1701686");
  });
  it("같은 authorId·다른 표기는 같은 행 — 표기는 resolveAuthor가 덧붙이지 않고 논문 행의 이름에서 온다(저자 스펙 §17.3)", async () => {
    const db = await createTestDb();
    const id1 = await resolveAuthor(db, { name: "Amanda Askell", authorId: "119609682" });
    const id2 = await resolveAuthor(db, { name: "A. Askell", authorId: "119609682" });
    expect(id2).toBe(id1);
    const [before] = await db.select().from(authors).where(eq(authors.id, id1));
    expect(before.aliases).toEqual([]);
    const paperId = await seedPaper(db, { title: "P" });
    await replacePaperAuthors(db, paperId, [{ authorId: id2, s2AuthorId: "119609682", s2Affiliations: [], listedName: "A. Askell" }]);
    const [after] = await db.select().from(authors).where(eq(authors.id, id1));
    expect(after.aliases).toEqual(["A. Askell"]);
    const [row] = await db.select().from(paperAuthors).where(eq(paperAuthors.paperId, paperId));
    expect(row).toMatchObject({ listedName: "A. Askell", listedS2AuthorId: "119609682" });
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

describe("resolveAuthor — 별칭 id 승계(§8.3 '교정은 재수확을 이긴다')", () => {
  it("계약 1: 교정된 행(s2AuthorId=NEW, s2IdAliases=[OLD])은 S2가 옛 id OLD를 줘도 같은 행 — 새 행 0", async () => {
    const db = await createTestDb();
    const [corrected] = await db.insert(authors).values({
      name: "Naman Goyal", slug: "naman-goyal", s2AuthorId: "NEW", s2IdAliases: ["OLD"],
    }).returning();
    const id = await resolveAuthor(db, { name: "Naman Goyal", authorId: "OLD" });
    expect(id).toBe(corrected.id);
    expect(await db.select().from(authors)).toHaveLength(1);
    const [a] = await db.select().from(authors).where(eq(authors.id, id));
    expect(a.s2AuthorId).toBe("NEW"); // 재수확이 교정을 되돌리지 않는다
  });
  it("계약 2: 정규화된 name + aliases 행에 옛 표기 name-only 입력 → 같은 행", async () => {
    const db = await createTestDb();
    const [row] = await db.insert(authors).values({
      name: "Ilya Sutskever", slug: "ilya-sutskever", s2AuthorId: "1701686", aliases: ["I. Sutskever"],
    }).returning();
    const id = await resolveAuthor(db, { name: "I. Sutskever", authorId: null });
    expect(id).toBe(row.id);
    expect(await db.select().from(authors)).toHaveLength(1);
  });
  it("계약 3: 되돌리기 대칭 — s2AuthorId=OLD·aliases=[]로 복원된 행은 OLD로 같은 행, NEW는 더 이상 우리 행이 아니다", async () => {
    const db = await createTestDb();
    const [reverted] = await db.insert(authors).values({
      name: "Naman Goyal", slug: "naman-goyal", s2AuthorId: "OLD", s2IdAliases: [],
    }).returning();
    expect(await resolveAuthor(db, { name: "Naman Goyal", authorId: "OLD" })).toBe(reverted.id);
    const other = await resolveAuthor(db, { name: "Naman Goyal", authorId: "NEW" });
    expect(other).not.toBe(reverted.id); // NEW는 별칭에도 없으니 새 행(다른 사람)
    expect(await db.select().from(authors)).toHaveLength(2);
  });
  it("s2 경로: 정확 일치 행이 별칭 일치 행보다 우선한다(둘 다 있을 때)", async () => {
    const db = await createTestDb();
    // 별칭 행을 **먼저** 넣는다 — 삽입 순서로 우연히 통과하는 길을 막는다(리뷰 라운드 1).
    await db.insert(authors).values({ name: "B", slug: "b", s2AuthorId: "Y", s2IdAliases: ["X"] });
    const [exact] = await db.insert(authors).values({ name: "A", slug: "a", s2AuthorId: "X" }).returning();
    expect(await resolveAuthor(db, { name: "A", authorId: "X" })).toBe(exact.id);
  });
  it("name 경로: 정확 name 행이 타인의 aliases 일치 행보다 우선한다(name-only는 약한 증거 — 리뷰 라운드 1)", async () => {
    const db = await createTestDb();
    // 타인(s2=B)의 aliases에 같은 표기가 들어 있고 정확 name 행(s2=A)은 나중에 들어온다.
    // s2AuthorId 1순위 정렬이면 "B" > "A"라 타인으로 해소된다.
    await db.insert(authors).values({ name: "Other Person", slug: "other-person", s2AuthorId: "B", aliases: ["J. Smith"] });
    const [exact] = await db.insert(authors).values({ name: "J. Smith", slug: "j-smith", s2AuthorId: "A" }).returning();
    expect(await resolveAuthor(db, { name: "J. Smith", authorId: null })).toBe(exact.id);
  });
});
