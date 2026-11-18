/**
 * 팀·기관 이름 저자 한 번 정리(src/authors/team-cleanup.ts runTeamCleanup · scripts/clean-team-authors.ts의 본체 · 저자 스펙 §17.7, PGlite).
 * 계약: 셈만은 같은 트랜잭션을 되감는다(쓰기 0 · 수는 적용과 같다) · 적용 = 팀·기관 이름 논문 행을 빼고(행은 남는다) 위치를 앞에서 뺀 수만큼 당긴다
 * (같은 저자 두 번으로 생긴 빈 번호는 그대로) · 팀 이름이 붙은 행의 이름을 고치고(slug 그대로) 빈 논문 행 이름을 적힌 글자로 채운다 · 다른 행의 빈
 * 이름은 그대로 · 첫 쪽 읽기는 저자 위치를 가리킬 때만 비운다 · 같은 이름이 된 서재 저자를 알린다 · 다시 돌리면 0.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { asc, count, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, paperAuthors, papers, type PrintedAffiliations } from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";
import { runTeamCleanup } from "@/authors/team-cleanup";
import { seedInstitution, seedPaper } from "../institutions/fixture";

let db: TestDb;
let ids: Record<string, string>;

const reading = (positions: number[]): PrintedAffiliations => ({
  v: 1, status: "read", source: "llm", readAt: "2026-11-15T00:00:00.000Z", model: null, hasInfo: true,
  authorListMatches: positions.length > 0 ? true : null, unassigned: [],
  institutions: [{ name: "OpenAI", unit: null, printed: "OpenAI", kind: "team", authorPositions: positions }],
});

async function author(name: string, slug: string, s2: string | null): Promise<string> {
  const [r] = await db.insert(authors).values({ name, slug, s2AuthorId: s2 }).returning({ id: authors.id });
  return r.id;
}

beforeEach(async () => {
  db = await createTestDb();
  await seedInstitution(db, "openai", { name: "OpenAI" });
  const org = await author("OpenAI", "openai", "S-ORG");
  const gemini = await author("Gemini Team", "gemini-team", null);
  const glued = await author("OpenAI John Roe", "openai-john-roe", "S-2");
  const jane = await author("Jane Doe", "jane-doe", "S-1");
  const otherJohn = await author("John Roe", "john-roe", "S-9");
  const kim = await author("Min Kim", "min-kim", "S-3");
  const report = await seedPaper(db, { title: "Report" }); // 0 OpenAI · 1 Jane · 2 붙은 꼴 — 팀 이름만 적힌 읽기
  const card = await seedPaper(db, { title: "Card" }); // 0 붙은 꼴 · 1 Jane — 저자 위치를 가리킨 읽기(위치가 그대로라 그대로)
  const big = await seedPaper(db, { title: "Big" }); // 0 Gemini Team · 1 Jane · 3 Kim(2는 같은 저자 두 번으로 빈 번호) — 저자 위치를 가리킨 읽기
  const teamOnly = await seedPaper(db, { title: "TeamOnly" }); // 0 OpenAI 하나
  const other = await seedPaper(db, { title: "Other" }); // 손대지 않는 논문
  await db.insert(paperAuthors).values([
    { paperId: report, authorId: org, position: 0 },
    { paperId: report, authorId: jane, position: 1, affiliation: "OpenAI", affiliations: ["OpenAI"] },
    { paperId: report, authorId: glued, position: 2 },
    { paperId: card, authorId: glued, position: 0 },
    { paperId: card, authorId: jane, position: 1, listedName: "Jane Doe", listedS2AuthorId: "S-1" },
    { paperId: big, authorId: gemini, position: 0 },
    { paperId: big, authorId: jane, position: 1 },
    { paperId: big, authorId: kim, position: 3 },
    { paperId: teamOnly, authorId: org, position: 0 },
    { paperId: other, authorId: otherJohn, position: 0 },
  ]);
  await db.update(papers).set({ printedAffiliations: reading([]) }).where(eq(papers.id, report));
  await db.update(papers).set({ printedAffiliations: reading([0, 1]) }).where(eq(papers.id, card));
  await db.update(papers).set({ printedAffiliations: reading([1, 3]) }).where(eq(papers.id, big));
  ids = { org, gemini, glued, jane, otherJohn, kim, report, card, big, teamOnly, other };
});

const rowsOf = async (paperId: string) => db
  .select({ position: paperAuthors.position, authorId: paperAuthors.authorId, listedName: paperAuthors.listedName, affiliations: paperAuthors.affiliations })
  .from(paperAuthors).where(eq(paperAuthors.paperId, paperId)).orderBy(asc(paperAuthors.position));
const nameOf = async (id: string) => (await db.select({ name: authors.name, slug: authors.slug }).from(authors).where(eq(authors.id, id)))[0];
const printedOf = async (paperId: string) => (await db.select({ v: papers.printedAffiliations }).from(papers).where(eq(papers.id, paperId)))[0].v;
const totalRows = async (tx: Db): Promise<number> => Number((await tx.select({ n: count() }).from(paperAuthors))[0].n);

describe("runTeamCleanup — 셈만", () => {
  it("보고는 적용과 같고 쓰기는 0이다", async () => {
    const r = await runTeamCleanup(db, { apply: false, measure: totalRows });
    const byTitle = [...r.papers].sort((a, b) => cmpStr(a.title ?? "", b.title ?? ""));
    expect(byTitle.map((p) => [p.title, p.bylines, p.labeled.map((l) => l.person), p.before, p.after, p.readingCleared])).toEqual([
      ["Big", ["Gemini Team"], [], 3, 2, true],
      ["Card", [], ["John Roe"], 2, 2, false],
      ["Report", ["OpenAI"], ["John Roe"], 3, 2, false],
      ["TeamOnly", ["OpenAI"], [], 1, 0, false],
    ]);
    expect(r.renamed.map((x) => [x.from, x.to, x.slug])).toEqual([["OpenAI John Roe", "John Roe", "openai-john-roe"]]);
    expect(r.bylineAuthors.map((b) => [b.name, b.papers, b.left])).toEqual([["Gemini Team", 1, 0], ["OpenAI", 2, 0]]);
    expect(r.sameName.map((s) => s.name)).toEqual(["John Roe"]);
    expect(r.measured).toEqual({ before: 10, after: 7 });
    // 되감았다 — 행 · 이름 · 읽기 원본 그대로
    expect(await totalRows(db)).toBe(10);
    expect((await nameOf(ids.glued)).name).toBe("OpenAI John Roe");
    expect(await printedOf(ids.big)).toEqual(reading([1, 3]));
  });
});

describe("runTeamCleanup — 적용", () => {
  it("팀 행을 빼고 위치를 당긴다 · 붙은 꼴 행 이름을 고치고 빈 논문 행 이름을 적힌 글자로 · 다른 빈 이름은 그대로 · 다시 돌리면 0", async () => {
    await runTeamCleanup(db, { apply: true });
    expect((await rowsOf(ids.report)).map((x) => [x.position, x.authorId, x.listedName, x.affiliations])).toEqual([
      [0, ids.jane, null, ["OpenAI"]], // 소속은 같은 저자 값을 옮긴다 · 빈 이름은 그대로(다음 수확이 채운다)
      [1, ids.glued, "OpenAI John Roe", []],
    ]);
    expect((await rowsOf(ids.card)).map((x) => [x.position, x.authorId, x.listedName])).toEqual([
      [0, ids.glued, "OpenAI John Roe"], [1, ids.jane, "Jane Doe"],
    ]);
    expect((await rowsOf(ids.big)).map((x) => [x.position, x.authorId])).toEqual([[0, ids.jane], [2, ids.kim]]); // 빈 번호(2 → 1 당김 뒤 2)는 그대로
    expect(await rowsOf(ids.teamOnly)).toEqual([]);
    expect(await nameOf(ids.glued)).toEqual({ name: "John Roe", slug: "openai-john-roe" });
    expect(await nameOf(ids.org)).toEqual({ name: "OpenAI", slug: "openai" }); // 팀 행은 남는다
    expect(await printedOf(ids.report)).toEqual(reading([])); // 팀 이름만 적힌 읽기는 그대로
    expect(await printedOf(ids.card)).toEqual(reading([0, 1])); // 위치가 그대로라 그대로
    expect(await printedOf(ids.big)).toBeNull(); // 저자 위치를 가리킨 읽기 — 번호가 당겨져 다시 읽는다
    expect((await rowsOf(ids.other)).map((x) => x.authorId)).toEqual([ids.otherJohn]);

    const again = await runTeamCleanup(db, { apply: true });
    expect([again.papers.length, again.renamed.length, again.bylineAuthors.length]).toEqual([0, 0, 0]);
  });
});
