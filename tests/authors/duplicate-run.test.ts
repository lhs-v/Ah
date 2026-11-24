/**
 * 규칙 한 번 돌리기(src/authors/duplicate-run.ts runAuthorDuplicates — 저자 스펙 §17.5, PGlite) — 스크립트와 s2 잡 회차가 같이 부른다.
 * 셈만은 같은 트랜잭션을 되감는다(쓰기 0 · 수는 적용과 같다) · 적용은 auto 무리를 합치고 카드 표를 통째로 바꾼다 · 다시 돌리면 합칠 것이 없다 ·
 * 사람이 되돌린 합치기는 다시 자동으로 하지 않고 카드로 묻는다. 인박스 수·카드가 같은 술어(PAIR_AWAITING_USER)를 쓰는지도 여기서 본다.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authorMergeCandidates, authors, entityRelations, paperAuthors } from "@/db/schema";
import { runAuthorDuplicates } from "@/authors/duplicate-run";
import { undoAuthorMerge } from "@/authors/merge";
import { loadInboxCounts } from "@/inbox/counts";
import { loadAuthorDeck } from "@/inbox/load-author";
import { handleAuthorMerge } from "@/app/api/authors/merge/logic";
import { seedAlias, seedInstitution, seedPaper } from "../institutions/fixture";

let db: TestDb;
const people: Record<string, string> = {};

async function author(key: string, name: string, s2: string): Promise<string> {
  const [r] = await db.insert(authors).values({ name, slug: key, s2AuthorId: s2 }).returning({ id: authors.id });
  people[key] = r.id;
  return r.id;
}
async function paper(title: string, date: string, members: [string, string | null][]): Promise<string> {
  const id = await seedPaper(db, { title, date });
  await db.insert(paperAuthors).values(members.map(([key, aff], i) => ({
    paperId: id, authorId: people[key], position: i, affiliation: aff, affiliations: aff ? [aff] : [], listedName: key,
  })));
  return id;
}

beforeEach(async () => {
  db = await createTestDb();
  const anthropic = await seedInstitution(db, "anthropic", { name: "Anthropic" });
  await seedAlias(db, "Anthropic", anthropic);
  await author("amanda", "Amanda Askell", "119609682");
  await author("a-askell", "A. Askell", "2220750220");
  await author("co", "Coa One", "1");
  await author("tobias", "Tobias Roe", "2");
  await author("tobi", "Tobi Roe", "3");
  await author("cb", "Cob Two", "4");
  // 이름이 겹치지 않는 서재 저자 몇(흔한 이름 판정의 분모 — 논문 행이 있어야 서재 저자다)
  for (let i = 0; i < 40; i++) await author(`f${i}`, `Filler${i} Zed${i}`, `f${i}`);
  await paper("F", "2020-01-01", Array.from({ length: 40 }, (_, i) => [`f${i}`, null] as [string, null]));
  await paper("P1", "2022-12-15", [["amanda", "Anthropic"], ["co", "Anthropic"], ["tobias", null], ["cb", null]]);
  await paper("P2", "2023-10-20", [["a-askell", "Anthropic"], ["co", "Anthropic"]]);
  await paper("P3", "2023-01-01", [["tobi", null], ["co", null], ["cb", null]]);
  await paper("P4", "2021-01-01", [["amanda", null]]);
});

const merges = async () => db.select().from(entityRelations).where(eq(entityRelations.kind, "merged_into"));

describe("runAuthorDuplicates", () => {
  it("셈만은 되감는다 · 적용은 auto를 합치고 카드를 쓴다 · 다시 돌리면 합칠 것이 없다", async () => {
    const dry = await runAuthorDuplicates(db, { apply: false });
    expect(dry.outcomes).toEqual({ auto: 1, card: 1, none: 0 });
    expect(dry.merged.map((m) => [m.absorbedName, m.canonicalName])).toEqual([["A. Askell", "Amanda Askell"]]);
    expect(await merges()).toEqual([]); // 쓰기 0
    expect(await db.select().from(authorMergeCandidates)).toEqual([]);

    const r = await runAuthorDuplicates(db, { apply: true });
    expect(r.merged).toHaveLength(1);
    expect(r.cards).toBe(1); // Tobi/Tobias — 앞부분 이름은 사람에게
    expect((await merges())[0]).toMatchObject({ subjectId: people["a-askell"], objectAuthorId: people.amanda, source: "auto" });
    const again = await runAuthorDuplicates(db, { apply: true });
    expect(again.merged).toEqual([]);
    expect(again.cards).toBe(1);
  });

  it("카드 — 인박스 수와 카드가 같은 술어 · 판단하면 바로 빠지고 되돌리면 돌아온다", async () => {
    // 사람에게 물을 만한 쌍(src/authors/worth-asking.ts — 두 저자를 합쳐 서재 논문 3편 이상): Tobias 1편 + Tobi 1편으로는 묻지 않는다 — 한 편을 보탠다.
    await runAuthorDuplicates(db, { apply: true });
    expect((await loadInboxCounts(db)).author).toBe(0);
    await paper("P5", "2024-01-01", [["tobias", null]]);
    expect((await loadInboxCounts(db)).author).toBe(1);
    const deck = await loadAuthorDeck(db);
    expect(deck).toHaveLength(1);
    const card = deck[0];
    if (card.kind !== "pair") throw new Error("pair");
    expect([card.canonical.name, card.absorbed.name, card.match]).toEqual(["Tobias Roe", "Tobi Roe", "prefix"]);
    expect(card.closeCoauthorNames).toEqual(["Coa One", "Cob Two"]);

    const d = await handleAuthorMerge(db, { action: "distinct", a: card.canonical.authorId, b: card.absorbed.authorId });
    if (!d.ok || !("relationId" in d)) throw new Error("distinct");
    expect((await loadInboxCounts(db)).author).toBe(0);
    expect(await handleAuthorMerge(db, { action: "undo_distinct", relationId: d.relationId })).toEqual({ ok: true, undone: true });
    expect((await loadInboxCounts(db)).author).toBe(1);

    const m = await handleAuthorMerge(db, { action: "merge", canonicalId: card.canonical.authorId, absorbedId: card.absorbed.authorId });
    if (!m.ok || !("relationId" in m)) throw new Error("merge");
    expect((await loadInboxCounts(db)).author).toBe(0);
    const [rel] = (await merges()).filter((x) => x.source === "user");
    expect((rel.evidence as { decidedIn?: string; rule?: { match?: string } })).toMatchObject({ decidedIn: "inbox", rule: { match: "prefix" } });
    expect(await handleAuthorMerge(db, { action: "undo_merge", relationId: m.relationId })).toEqual({ ok: true, undone: true });
    expect((await loadInboxCounts(db)).author).toBe(1);
    expect(await handleAuthorMerge(db, { action: "nope" })).toMatchObject({ ok: false, status: 400 });
  });

  it("사람이 되돌린 자동 합치기는 다시 자동으로 하지 않는다 — 카드로 묻는다", async () => {
    await runAuthorDuplicates(db, { apply: true });
    const [rel] = await merges();
    expect((await undoAuthorMerge(db, { relationId: rel.id, by: "user", at: new Date() })).ok).toBe(true);
    const r = await runAuthorDuplicates(db, { apply: true });
    expect(r.merged).toEqual([]);
    expect(r.cards).toBe(2);
    expect((await db.select().from(authors).where(eq(authors.id, people["a-askell"])))[0].mergedIntoId).toBeNull();
  });
});
