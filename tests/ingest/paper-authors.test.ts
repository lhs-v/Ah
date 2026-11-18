/**
 * 저자 행 전량 교체(기관 스펙 §15.1 — src/ingest/paper-authors.ts replacePaperAuthors, PGlite). S2 수확 세 자리(인입 metadata·재수확·
 * 폴백 채움)가 이 함수로 paper_authors를 갈아 끼운다: 소속 칸(첫 쪽 소속)에 S2 문자열을 쓰지 않고 같은 저자의 값을 옮기는지, 위치 → 저자가
 * 바뀌면 읽기 원본(papers.printed_affiliations)을 비우는지, S2 문자열은 빈 authors.s2_affiliations에만 — 그리고 그 저자 행의 S2 id가 이 항목의
 * S2 id와 같을 때만(교정된 저자에 남의 프로필 값을 되채우지 않는다) — 묶음 문장으로 가는지를 본다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDb, type TestDb } from "../helpers/db";
import * as schema from "@/db/schema";
import { authors, paperAuthors, papers, type PrintedAffiliations } from "@/db/schema";
import { replacePaperAuthors, type AuthorRowInput } from "@/ingest/paper-authors";
import { linkAuthor, seedAuthorRow, seedPaper } from "../institutions/fixture";

/** 읽은 결과 한 벌 — 위치 0 저자의 소속 하나. */
const READ: PrintedAffiliations = {
  v: 1, status: "read", source: "llm", readAt: "2026-11-15T00:00:00.000Z", model: null,
  hasInfo: true, authorListMatches: true, unassigned: [],
  institutions: [{ name: "Google", unit: "Google Brain", printed: "Google Brain", kind: "affiliation", authorPositions: [0] }],
};

/** S2 항목 한 자리 — s2AuthorId 생략 = 이름만 온 S2 항목(null). */
const row = (authorId: string, s2Affiliations: string[] = [], s2AuthorId: string | null = null): AuthorRowInput =>
  ({ authorId, s2AuthorId, s2Affiliations, listedName: `listed ${authorId.slice(0, 4)}` });

/** S2 정체성이 있는 저자 행(s2_author_id = `S2-<slug>`) — 채움 대조 키가 있어야 S2 문자열이 간다. */
async function seedS2Author(db: TestDb, slug: string): Promise<{ id: string; s2: string }> {
  const s2 = `S2-${slug}`;
  const [a] = await db.insert(authors).values({ name: slug, slug, s2AuthorId: s2 }).returning({ id: authors.id });
  return { id: a.id, s2 };
}

async function setPrinted(db: TestDb, paperId: string, v: PrintedAffiliations | null): Promise<void> {
  await db.update(papers).set({ printedAffiliations: v }).where(eq(papers.id, paperId));
}

async function printedOf(db: TestDb, paperId: string): Promise<PrintedAffiliations | null> {
  const [p] = await db.select({ v: papers.printedAffiliations }).from(papers).where(eq(papers.id, paperId));
  return p.v;
}

async function rowsOf(db: TestDb, paperId: string) {
  return db
    .select({
      authorId: paperAuthors.authorId, position: paperAuthors.position,
      affiliation: paperAuthors.affiliation, affiliations: paperAuthors.affiliations,
    })
    .from(paperAuthors)
    .where(eq(paperAuthors.paperId, paperId))
    .orderBy(paperAuthors.position);
}

async function s2AffOf(db: TestDb, authorId: string): Promise<string[]> {
  const [a] = await db.select({ v: authors.s2Affiliations }).from(authors).where(eq(authors.id, authorId));
  return a.v;
}

describe("replacePaperAuthors — 저자 행 전량 교체(기관 스펙 §15.1)", () => {
  it("소속은 같은 저자 id의 값을 옮긴다 — 순서가 바뀌어도 · S2 문자열은 paper_authors에 쓰지 않는다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P" });
    const a = await seedAuthorRow(db, "a");
    const b = await seedAuthorRow(db, "b");
    await linkAuthor(db, p, a, 0, "Google", ["Google", "Stanford University"]);
    await linkAuthor(db, p, b, 1, "Princeton University");

    const r = await replacePaperAuthors(db, p, [row(b, ["S2 Profile B"]), row(a, ["S2 Profile A"])]);

    expect(r).toEqual({ sequenceChanged: true });
    expect(await rowsOf(db, p)).toEqual([
      { authorId: b, position: 0, affiliation: "Princeton University", affiliations: ["Princeton University"] },
      { authorId: a, position: 1, affiliation: "Google", affiliations: ["Google", "Stanford University"] },
    ]);
  });

  it("새 저자는 소속이 비어 있다(null·[]) · 목록에서 빠진 저자의 행은 사라진다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P" });
    const a = await seedAuthorRow(db, "a");
    const b = await seedAuthorRow(db, "b");
    const c = await seedAuthorRow(db, "c");
    await linkAuthor(db, p, a, 0, "Google");
    await linkAuthor(db, p, b, 1, "MIT");

    await replacePaperAuthors(db, p, [row(a), row(c, ["University of Washington"])]);

    expect(await rowsOf(db, p)).toEqual([
      { authorId: a, position: 0, affiliation: "Google", affiliations: ["Google"] },
      { authorId: c, position: 1, affiliation: null, affiliations: [] },
    ]);
  });

  it("위치 → 저자가 그대로면 읽기 원본을 두고, 바뀌면 비운다(실패 기록도)", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P" });
    const a = await seedAuthorRow(db, "a");
    const b = await seedAuthorRow(db, "b");
    const c = await seedAuthorRow(db, "c");
    await linkAuthor(db, p, a, 0, "Google");
    await linkAuthor(db, p, b, 1, null);
    await setPrinted(db, p, READ);

    expect(await replacePaperAuthors(db, p, [row(a), row(b)])).toEqual({ sequenceChanged: false });
    expect(await printedOf(db, p)).toEqual(READ);

    // 가운데 끼어든 저자 — b의 위치가 1 → 2로 밀려 원본의 위치가 더는 맞지 않는다.
    expect(await replacePaperAuthors(db, p, [row(a), row(c), row(b)])).toEqual({ sequenceChanged: true });
    expect(await printedOf(db, p)).toBeNull();

    await setPrinted(db, p, { v: 1, status: "failed", attempts: 2, at: "2026-11-15T00:00:00.000Z", error: "parse" });
    expect(await replacePaperAuthors(db, p, [row(a), row(c)])).toEqual({ sequenceChanged: true });
    expect(await printedOf(db, p)).toBeNull();
  });

  it("S2 문자열은 authors.s2_affiliations가 빈 저자에게만 채운다 — 이미 있는 프로필 값은 덮지 않는다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P" });
    const empty = await seedS2Author(db, "empty");
    const profiled = await seedS2Author(db, "profiled");
    const none = await seedS2Author(db, "none");
    await db.update(authors).set({ s2Affiliations: ["OpenAI"] }).where(eq(authors.id, profiled.id));

    await replacePaperAuthors(db, p, [
      row(empty.id, ["Google", "Stanford University"], empty.s2), row(profiled.id, ["Google"], profiled.s2), row(none.id, [], none.s2),
    ]);

    expect(await s2AffOf(db, empty.id)).toEqual(["Google", "Stanford University"]);
    expect(await s2AffOf(db, profiled.id)).toEqual(["OpenAI"]);
    expect(await s2AffOf(db, none.id)).toEqual([]);
    // 첫 쪽 소속 칸은 비어 있다 — S2 문자열은 여기로 오지 않는다.
    expect((await rowsOf(db, p)).map((r) => [r.affiliation, r.affiliations])).toEqual([[null, []], [null, []], [null, []]]);
  });

  it("S2 문자열은 그 저자 행의 S2 id가 이 항목의 S2 id와 같을 때만 — 교정된 저자(옛 id로 와 s2_id_aliases로 이어진 행)·이름만 온 항목은 채우지 않는다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P" });
    // 정체성 교정 뒤: 현 id NEW · 옛 id OLD는 별칭 · 교정이 남의 프로필 값을 비웠다(s2_affiliations []). S2 논문 응답은 여전히 OLD를 준다.
    const [corrected] = await db.insert(authors)
      .values({ name: "Ashish Vaswani", slug: "ashish-vaswani", s2AuthorId: "NEW", s2IdAliases: ["OLD"] }).returning({ id: authors.id });
    const nameOnly = await seedAuthorRow(db, "name-only"); // S2 id 없는 행 — 이름만 온 S2 항목이 이어진다
    const legacy = await seedS2Author(db, "legacy");

    await replacePaperAuthors(db, p, [
      row(corrected.id, ["Stanford University"], "OLD"), // 옛 id 주인의 프로필 문자열
      row(nameOnly, ["MIT"], null),
      row(legacy.id, ["Google"], ""), // 빈 id도 대조 키가 아니다
    ]);
    expect(await s2AffOf(db, corrected.id)).toEqual([]);
    expect(await s2AffOf(db, nameOnly)).toEqual([]);
    expect(await s2AffOf(db, legacy.id)).toEqual([]);

    // 현 id로 오면(S2가 고쳐 줌) 채운다.
    await replacePaperAuthors(db, p, [row(corrected.id, ["Google Brain"], "NEW"), row(nameOnly), row(legacy.id, ["Google"], legacy.s2)]);
    expect(await s2AffOf(db, corrected.id)).toEqual(["Google Brain"]);
    expect(await s2AffOf(db, legacy.id)).toEqual(["Google"]);
  });

  it("같은 저자가 목록에 두 번 와도 던지지 않는다 — 첫 자리만 남고, 같은 목록을 다시 넣으면 바뀌지 않은 것으로 읽는다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P" });
    const s2a = await seedS2Author(db, "a");
    const a = s2a.id;
    const b = await seedAuthorRow(db, "b");

    await replacePaperAuthors(db, p, [row(a, ["X"], s2a.s2), row(b), row(a, ["Y"], s2a.s2)]);
    expect((await rowsOf(db, p)).map((r) => [r.authorId, r.position])).toEqual([[a, 0], [b, 1]]);
    expect(await s2AffOf(db, a)).toEqual(["X"]); // 첫 자리의 문자열

    await setPrinted(db, p, READ);
    expect(await replacePaperAuthors(db, p, [row(a), row(b), row(a)])).toEqual({ sequenceChanged: false });
    expect(await printedOf(db, p)).toEqual(READ);

    // 앞에서 겹치면 위치에 빈 번호가 생긴다(0·2 — 종전 행별 onConflictDoNothing과 같은 결과). 다시 넣어도 그대로다.
    const q = await seedPaper(db, { title: "Q" });
    await replacePaperAuthors(db, q, [row(a), row(a), row(b)]);
    expect((await rowsOf(db, q)).map((r) => [r.authorId, r.position])).toEqual([[a, 0], [b, 2]]);
    await setPrinted(db, q, READ);
    expect(await replacePaperAuthors(db, q, [row(a), row(a), row(b)])).toEqual({ sequenceChanged: false });
    expect(await printedOf(db, q)).toEqual(READ);
  });

  it("저자 행이 없던 논문에 처음 넣으면 sequenceChanged는 false지만 저자 없이 읽힌 원본은 비운다 · 빈 목록 → 빈 목록은 그대로", async () => {
    const db = await createTestDb();
    const a = await seedAuthorRow(db, "a");
    // 저자 없이 읽힌 원본(pdf_only·metadata 전) — 위치가 하나도 없다(바이라인뿐).
    const byline: PrintedAffiliations = { ...READ, institutions: [{ ...READ.institutions[0], authorPositions: [] }] };
    const p = await seedPaper(db, { title: "P" });
    await setPrinted(db, p, byline);
    expect(await replacePaperAuthors(db, p, [row(a)])).toEqual({ sequenceChanged: false });
    expect(await printedOf(db, p)).toBeNull();

    const q = await seedPaper(db, { title: "Q" });
    await setPrinted(db, q, byline);
    expect(await replacePaperAuthors(db, q, [])).toEqual({ sequenceChanged: false });
    expect(await printedOf(db, q)).toEqual(byline);
  });

  it("저자가 묶음 크기(500)를 넘어도 전원이 제자리에 들어가고, 다시 넣으면 바뀌지 않은 것으로 읽는다(대형 보고서)", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "Gemini" });
    const ids = (await db.insert(authors)
      .values(Array.from({ length: 1201 }, (_, i) => ({ name: `Author ${i}`, slug: `author-${i}` })))
      .returning({ id: authors.id })).map((r) => r.id);

    await replacePaperAuthors(db, p, ids.map((id) => row(id)));
    const got = await rowsOf(db, p);
    expect(got).toHaveLength(1201);
    expect(got.every((r, i) => r.position === i && r.authorId === ids[i])).toBe(true);

    await setPrinted(db, p, READ);
    expect(await replacePaperAuthors(db, p, ids.map((id) => row(id)))).toEqual({ sequenceChanged: false });
    expect(await printedOf(db, p)).toEqual(READ);
  });

  it("S2 문자열 채움도 묶음(500행) 경계를 넘어 저자마다 제 값이 간다 — 대조가 어긋난 행·이미 찬 행은 묶음 안에서도 건너뛴다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "Gemini" });
    const n = 1201;
    const ids = (await db.insert(authors)
      .values(Array.from({ length: n }, (_, i) => ({ name: `Author ${i}`, slug: `author-${i}`, s2AuthorId: `S2-${i}` })))
      .returning({ id: authors.id })).map((r) => r.id);
    await db.update(authors).set({ s2Affiliations: ["Kept"] }).where(eq(authors.id, ids[700])); // 이미 찬 칸(둘째 묶음)

    // 둘째 묶음 첫 행(500)은 S2 id가 어긋난다 · 마지막 묶음(1000~)에도 값이 간다 · 1200은 빈 목록이라 보내지 않는다
    await replacePaperAuthors(db, p, ids.map((id, i) =>
      row(id, i === 1200 ? [] : [`Inst ${i}`, "Shared Lab"], i === 500 ? "S2-someone-else" : `S2-${i}`)));

    const got = new Map((await db.select({ id: authors.id, v: authors.s2Affiliations }).from(authors)).map((r) => [r.id, r.v] as const));
    for (const i of [0, 1, 499, 501, 999, 1000, 1199]) expect(got.get(ids[i]), `저자 ${i}`).toEqual([`Inst ${i}`, "Shared Lab"]);
    expect(got.get(ids[500])).toEqual([]);
    expect(got.get(ids[700])).toEqual(["Kept"]);
    expect(got.get(ids[1200])).toEqual([]);
    const filled = [...got.values()].filter((v) => v.length > 0 && v[0] !== "Kept").length;
    expect(filled).toBe(n - 3); // 500·700·1200만 빠진다
  });

  it("논문 행을 먼저 잠근다 — 트랜잭션의 첫 문장이 papers … for update(소속 읽기 적용과 같은 잠금 순서: papers → paper_authors)", async () => {
    const base = await createTestDb();
    const p = await seedPaper(base, { title: "P" });
    const a = await seedS2Author(base, "a");
    // 같은 PGlite 위에 문장 기록기를 단 drizzle — 로거는 트랜잭션 세션에도 이어진다(BEGIN·SAVEPOINT는 드라이버 몫이라 기록에 없다).
    const statements: string[] = [];
    const db = drizzle(base.$client, { schema, logger: { logQuery: (q) => { statements.push(q); } } });
    await replacePaperAuthors(db, p, [row(a.id, ["MIT"], a.s2)]);
    expect(statements[0]).toMatch(/^select .* from "papers" where .* for update$/is);
    expect(statements.findIndex((s) => /paper_authors/.test(s))).toBeGreaterThan(0);
    expect(statements.filter((s) => /^\s*update authors as a/i.test(s))).toHaveLength(1); // S2 문자열 채움 = 묶음 한 문장
  });

  it("호출자의 트랜잭션 안에서는 savepoint로 돈다 — 바깥이 되돌리면 교체도 같이 되돌아간다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P" });
    const a = await seedAuthorRow(db, "a");
    const b = await seedS2Author(db, "b");
    await linkAuthor(db, p, a, 0, "Google");
    await setPrinted(db, p, READ);

    await expect(db.transaction(async (tx) => {
      await replacePaperAuthors(tx, p, [row(b.id, ["MIT"], b.s2)]);
      expect(await s2AffOf(tx as unknown as TestDb, b.id)).toEqual(["MIT"]); // 안에서는 채워졌다 — 되돌림이 그것까지 걷는다
      throw new Error("되돌림");
    })).rejects.toThrow("되돌림");

    expect(await rowsOf(db, p)).toEqual([{ authorId: a, position: 0, affiliation: "Google", affiliations: ["Google"] }]);
    expect(await printedOf(db, p)).toEqual(READ);
    expect(await s2AffOf(db, b.id)).toEqual([]);
  });
});
