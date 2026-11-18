/**
 * 같은 사람 두 저자 행 합치기·되돌리기(src/authors/merge.ts · 저자 스펙 §17.2, PGlite). 계약:
 *   합치기 = 논문 행(빈 이름은 흡수된 행의 이름을 받는다)·소속 관찰·S2 id가 정본으로 · 관계 한 줄(author merged_into author) · 캐시 둘(merged_into_id·
 *   aliases) · resolveAuthor는 흡수된 행의 S2 id·이름으로 와도 정본으로(재수확이 흡수된 행을 되살리지 않는다).
 *   되돌리기 = 근거에 적은 것으로 정확히(합친 뒤 수확이 흡수된 S2 id로 붙인 논문까지) · 관계는 철회(근거에 retracted) · 캐시가 다시 선다.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, entityRelations, paperAuthors } from "@/db/schema";
import { markAuthorsDistinct, mergeAuthors, mergedAuthorRedirectSlug, undoAuthorMerge, undoAuthorsDistinct } from "@/authors/merge";
import { loadAuthorVariants } from "@/authors/aliases";
import { addAuthorObservations, settleCurrentAffiliation } from "@/institutions/relations";
import { resolveAuthor } from "@/ingest/authors";
import { replacePaperAuthors } from "@/ingest/paper-authors";
import { seedPaper } from "../institutions/fixture";

let db: TestDb;
let ids: { c: string; a: string; p1: string; p2: string; p3: string };

async function author(name: string, slug: string, s2: string | null, over: Partial<typeof authors.$inferInsert> = {}): Promise<string> {
  const [r] = await db.insert(authors).values({ name, slug, s2AuthorId: s2, ...over }).returning({ id: authors.id });
  return r.id;
}
const row = async (id: string) => (await db.select().from(authors).where(eq(authors.id, id)))[0];
const papersOf = async (id: string) =>
  (await db.select({ paperId: paperAuthors.paperId, listedName: paperAuthors.listedName }).from(paperAuthors).where(eq(paperAuthors.authorId, id)))
    .sort((x, y) => (x.paperId < y.paperId ? -1 : 1));

beforeEach(async () => {
  db = await createTestDb();
  const c = await author("Amanda Askell", "amanda-askell", "119609682", { identityVerdict: "confirmed" });
  const a = await author("A. Askell", "a-askell", "2220750220", { legacyAliases: ["A Askell"], aliases: ["A Askell"] });
  const p1 = await seedPaper(db, { title: "P1", date: "2022-12-15" });
  const p2 = await seedPaper(db, { title: "P2", date: "2023-10-20" });
  const p3 = await seedPaper(db, { title: "P3", date: "2024-01-10" });
  await db.insert(paperAuthors).values([
    { paperId: p1, authorId: c, position: 0, listedName: "Amanda Askell", listedS2AuthorId: "119609682" },
    { paperId: p2, authorId: a, position: 3, affiliation: "Anthropic", affiliations: ["Anthropic"] }, // 0076 이전 행 — 이름 없음
    { paperId: p3, authorId: a, position: 1, listedName: "A. Askell", listedS2AuthorId: "2220750220" },
  ]);
  await addAuthorObservations(db, [{ authorId: a, raw: "Anthropic PBC", validFrom: "2024-02-01", source: "paper_version", paperId: p3, paperVersion: "v2" }]);
  await settleCurrentAffiliation(db, {
    authorId: a,
    observation: { authorId: a, raw: "Anthropic", validFrom: "2024-03-01", source: "author_verify", evidence: { url: "https://example.org/team", quote: "A. Askell, Anthropic" } },
  });
  ids = { c, a, p1, p2, p3 };
});

describe("mergeAuthors", () => {
  it("논문 행·소속 관찰·S2 id·관계·캐시가 정본으로 — 다른 표기와 편수가 선다", async () => {
    const r = await mergeAuthors(db, { absorbedId: ids.a, canonicalId: ids.c, source: "auto", evidence: { rule: { match: "initial" } } });
    expect(r).toMatchObject({ ok: true, inserted: true });
    expect(await papersOf(ids.a)).toEqual([]);
    expect((await papersOf(ids.c)).map((x) => x.listedName).sort()).toEqual(["A. Askell", "A. Askell", "Amanda Askell"]); // P2는 흡수된 행의 이름을 받았다
    const [c, a] = [await row(ids.c), await row(ids.a)];
    expect(a.mergedIntoId).toBe(ids.c);
    expect(c.s2IdAliases).toEqual(["2220750220"]);
    expect(c.currentAffiliation).toBe("Anthropic");
    expect(a.currentAffiliation).toBeNull();
    expect(c.aliases).toEqual(["A. Askell"]); // 정본의 행은 모두 이름이 있어 옛 값(legacy)은 들지 않는다
    expect(await loadAuthorVariants(db, ids.c)).toEqual([{ name: "A. Askell", papers: 2 }]);
    const obs = await db.select().from(entityRelations).where(and(eq(entityRelations.kind, "affiliated_with"), eq(entityRelations.subjectId, ids.c)));
    expect(obs.map((o) => o.source).sort()).toEqual(["author_verify", "paper_version"]);
    const [rel] = await db.select().from(entityRelations).where(eq(entityRelations.kind, "merged_into"));
    expect(rel).toMatchObject({ subjectKind: "author", subjectId: ids.a, objectAuthorId: ids.c, source: "auto", supersededBy: null, validFrom: null });
    expect(await mergedAuthorRedirectSlug(db, "a-askell")).toBe("amanda-askell");
    expect(await mergedAuthorRedirectSlug(db, "amanda-askell")).toBeNull();
  });

  it("재수확은 흡수된 행을 되살리지 않는다 — S2 id·이름만 온 항목·레거시 승격 모두 정본으로", async () => {
    await mergeAuthors(db, { absorbedId: ids.a, canonicalId: ids.c, source: "auto", evidence: {} });
    const before = (await db.select({ id: authors.id }).from(authors)).length;
    expect(await resolveAuthor(db, { name: "A. Askell", authorId: "2220750220" })).toBe(ids.c);
    expect(await resolveAuthor(db, { name: "A. Askell", authorId: null })).toBe(ids.c);
    const p4 = await seedPaper(db, { title: "P4", date: "2025-01-01" });
    const via = await resolveAuthor(db, { name: "A. Askell", authorId: "2220750220" });
    await replacePaperAuthors(db, p4, [{ authorId: via, s2AuthorId: "2220750220", s2Affiliations: [], listedName: "A. Askell" }]);
    expect((await db.select({ id: authors.id }).from(authors)).length).toBe(before);
    expect((await papersOf(ids.c)).some((x) => x.paperId === p4)).toBe(true);
  });

  it("되돌리기는 정확히 되감는다 — 합친 뒤 흡수된 S2 id로 붙은 논문도 · 받은 이름은 비운다 · 관계는 철회", async () => {
    const m = await mergeAuthors(db, { absorbedId: ids.a, canonicalId: ids.c, source: "auto", evidence: {} });
    if (!m.ok) throw new Error("merge");
    const p4 = await seedPaper(db, { title: "P4", date: "2025-01-01" });
    await replacePaperAuthors(db, p4, [{ authorId: ids.c, s2AuthorId: "2220750220", s2Affiliations: [], listedName: "A. Askell" }]);
    const u = await undoAuthorMerge(db, { relationId: m.relationId, by: "user", at: new Date("2026-11-18T00:00:00Z") });
    expect(u).toMatchObject({ ok: true, papers: 3 });
    expect((await papersOf(ids.c)).map((x) => x.paperId)).toEqual([ids.p1]);
    const back = await papersOf(ids.a);
    expect(back.find((x) => x.paperId === ids.p2)?.listedName).toBeNull(); // 받았던 이름을 비웠다
    expect(back.map((x) => x.paperId).sort()).toEqual([ids.p2, ids.p3, p4].sort());
    const [c, a] = [await row(ids.c), await row(ids.a)];
    expect(a.mergedIntoId).toBeNull();
    expect(c.s2IdAliases).toEqual([]);
    expect(a.currentAffiliation).toBe("Anthropic");
    expect(c.currentAffiliation).toBeNull();
    expect(c.aliases).toEqual([]);
    expect(a.aliases).toEqual(["A Askell"]); // 이름 없는 행(P2)이 돌아와 옛 값이 다시 든다(자기 이름 "A. Askell"은 빠진다)
    const [rel] = await db.select().from(entityRelations).where(eq(entityRelations.kind, "merged_into"));
    expect(rel.supersededBy).toBe(rel.id);
    expect((rel.evidence as { retracted?: { by: string } }).retracted?.by).toBe("user");
    expect(await undoAuthorMerge(db, { relationId: m.relationId, by: "user", at: new Date() })).toEqual({ ok: false, reason: "not_found" });
  });

  it("거절 — 같은 논문의 두 저자 · '다른 사람' 판단 · 이미 합쳐짐 · 정본이 그 뒤 합쳐졌으면 되돌리기 거절", async () => {
    await db.insert(paperAuthors).values({ paperId: ids.p1, authorId: ids.a, position: 5 });
    expect(await mergeAuthors(db, { absorbedId: ids.a, canonicalId: ids.c, source: "auto", evidence: {} })).toEqual({ ok: false, reason: "co_authors" });
    await db.delete(paperAuthors).where(and(eq(paperAuthors.paperId, ids.p1), eq(paperAuthors.authorId, ids.a)));

    const d = await markAuthorsDistinct(db, { a: ids.c, b: ids.a });
    if (!d.ok) throw new Error("distinct");
    expect(await mergeAuthors(db, { absorbedId: ids.a, canonicalId: ids.c, source: "user", evidence: {} })).toEqual({ ok: false, reason: "marked_distinct" });
    expect(await undoAuthorsDistinct(db, { relationId: d.relationId, at: new Date() })).toEqual({ ok: true });

    const m = await mergeAuthors(db, { absorbedId: ids.a, canonicalId: ids.c, source: "user", evidence: {} });
    if (!m.ok) throw new Error("merge");
    expect(await mergeAuthors(db, { absorbedId: ids.a, canonicalId: ids.c, source: "user", evidence: {} })).toEqual({ ok: false, reason: "already_merged" });
    const d2 = await author("Amanda D. Askell", "amanda-d-askell", "999");
    expect((await mergeAuthors(db, { absorbedId: ids.c, canonicalId: d2, source: "user", evidence: {} })).ok).toBe(true);
    expect(await undoAuthorMerge(db, { relationId: m.relationId, by: "user", at: new Date() })).toEqual({ ok: false, reason: "canonical_merged" });
    expect(await resolveAuthor(db, { name: "A. Askell", authorId: "2220750220" })).toBe(d2); // 사슬 끝
  });
});
