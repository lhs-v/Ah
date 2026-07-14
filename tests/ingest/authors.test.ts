import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { resolveAuthor } from "@/ingest/authors";
import { authors } from "@/db/schema";
import { eq } from "drizzle-orm";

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
    const [legacy] = await db.insert(authors).values({ name: "Ashish Vaswani" }).returning();
    const id = await resolveAuthor(db, { name: "Ashish Vaswani", authorId: "1741101" });
    expect(id).toBe(legacy.id);
    const [a] = await db.select().from(authors).where(eq(authors.id, legacy.id));
    expect(a.s2AuthorId).toBe("1741101");
  });
  it("authorId 없으면 name 매칭(s2 보유 행 우선), 없으면 신규", async () => {
    const db = await createTestDb();
    await db.insert(authors).values({ name: "Kim", s2AuthorId: "9" });
    await db.insert(authors).values({ name: "Kim" });
    const id = await resolveAuthor(db, { name: "Kim", authorId: null });
    const [a] = await db.select().from(authors).where(eq(authors.id, id));
    expect(a.s2AuthorId).toBe("9"); // 정체성 있는 행 우선
  });
});
