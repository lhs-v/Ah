/**
 * S2 저자 목록 → 논문 저자 행(src/ingest/paper-authors.ts writeS2Authors · 저자 스펙 §17.7, PGlite) — 수확 세 자리가 부르는 한 자리.
 * 계약: 팀·기관 이름 자리는 저자 행을 만들지도 풀지도 않는다 · 위치는 남은 사람 순서 · 팀 이름이 붙어 온 사람은 뒤 부분 이름으로 풀리고 그 꼴로
 * 만들어진 행은 사람 이름으로 고친다(검증기가 고친 이름은 그대로 · slug 그대로) · 논문 행 이름은 적힌 글자 그대로 · 다른 표기에는 붙은 꼴이 서지 않는다 ·
 * 첫 쪽 읽기는 저자 목록에 기댈 때만 비운다 · 같은 목록을 다시 받으면 바뀐 것이 없다 · harvestPaper도 이 길을 탄다.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, paperAuthors, papers, type PrintedAffiliations } from "@/db/schema";
import { writeS2Authors, readingDependsOnAuthors, type S2AuthorEntry } from "@/ingest/paper-authors";
import { harvestPaper } from "@/ingest/harvest";
import { loadAuthorVariants } from "@/authors/aliases";
import type { PaperMeta } from "@/ingest/semantic-scholar";
import { seedInstitution, seedPaper } from "../institutions/fixture";

let db: TestDb;
beforeEach(async () => {
  db = await createTestDb();
  await seedInstitution(db, "openai", { name: "OpenAI" });
  await seedInstitution(db, "nvidia", { name: "Nvidia" });
});

const entry = (name: string, authorId: string | null = null): S2AuthorEntry => ({ name, authorId, affiliations: [] });
const rowsOf = async (paperId: string) => db
  .select({ position: paperAuthors.position, name: authors.name, slug: authors.slug, listedName: paperAuthors.listedName, s2: authors.s2AuthorId, authorId: authors.id })
  .from(paperAuthors).innerJoin(authors, eq(authors.id, paperAuthors.authorId))
  .where(eq(paperAuthors.paperId, paperId)).orderBy(paperAuthors.position);
const printedOf = async (paperId: string) => (await db.select({ v: papers.printedAffiliations }).from(papers).where(eq(papers.id, paperId)))[0].v;

/** 첫 쪽 읽기 — 팀 이름만(대조 null · 위치 없음) 또는 저자 위치를 가리키는 읽기. */
const reading = (positions: number[]): Extract<PrintedAffiliations, { status: "read" }> => ({
  v: 1, status: "read", source: "llm", readAt: "2026-11-15T00:00:00.000Z", model: null, hasInfo: true,
  authorListMatches: positions.length > 0 ? true : null, unassigned: [],
  institutions: [{ name: "OpenAI", unit: null, printed: "OpenAI", kind: "team", authorPositions: positions }],
});

describe("writeS2Authors — 팀·기관 이름은 저자가 아니다", () => {
  it("팀·기관 이름 자리는 저자 행이 되지 않고 위치는 남은 사람 순서 · 붙어 온 팀 이름은 떼고 논문 행 이름은 적힌 그대로", async () => {
    const p = await seedPaper(db, { title: "Report" });
    const r = await writeS2Authors(db, p, [
      entry("OpenAI", "S-ORG"), entry("Jane Doe", "S-1"), entry("Gemma Team John Roe", "S-2"), entry("Dream Team"),
    ]);
    expect(r.bylines).toEqual(["OpenAI", "Dream Team"]);
    expect((await rowsOf(p)).map((x) => [x.position, x.name, x.listedName, x.s2])).toEqual([
      [0, "Jane Doe", "Jane Doe", "S-1"],
      [1, "John Roe", "Gemma Team John Roe", "S-2"],
    ]);
    const all = await db.select({ name: authors.name, s2: authors.s2AuthorId, aliases: authors.aliases }).from(authors);
    expect(all.map((a) => a.name).sort()).toEqual(["Jane Doe", "John Roe"]); // "OpenAI"·"Dream Team" 행이 없다
    expect(all.find((a) => a.s2 === "S-ORG")).toBeUndefined();
    expect(all.find((a) => a.name === "John Roe")!.aliases).toEqual([]); // 붙은 꼴은 다른 표기가 아니다
  });

  it("그 꼴로 만들어진 행은 다시 받을 때 사람 이름으로 고친다(slug 그대로) — 검증기가 고친 이름은 그대로 · 다른 표기와 편수는 사람 이름 부분으로", async () => {
    const [glued] = await db.insert(authors).values({ name: "OpenAI John Roe", slug: "openai-john-roe", s2AuthorId: "S-2" }).returning({ id: authors.id });
    const [normalized] = await db.insert(authors).values({ name: "Jane Doe", slug: "jane-doe", s2AuthorId: "S-3" }).returning({ id: authors.id });
    const p = await seedPaper(db, { title: "Card" });
    await writeS2Authors(db, p, [entry("OpenAI John Roe", "S-2"), entry("Nvidia Jane Q. Doe", "S-3")]);
    const rows = await rowsOf(p);
    expect(rows.map((x) => [x.authorId, x.name, x.slug, x.listedName])).toEqual([
      [glued.id, "John Roe", "openai-john-roe", "OpenAI John Roe"],
      [normalized.id, "Jane Doe", "jane-doe", "Nvidia Jane Q. Doe"],
    ]);
    // 검증기가 정한 이름(Jane Doe)과 다른 사람 이름 부분("Jane Q. Doe")은 다른 표기로 서고, 편수는 붙은 꼴로 적힌 논문을 센다
    expect(await loadAuthorVariants(db, normalized.id)).toEqual([{ name: "Jane Q. Doe", papers: 1 }]);
    expect(await loadAuthorVariants(db, glued.id)).toEqual([]);
  });

  it("같은 목록을 다시 받으면 바뀐 것이 없다(위치 · 저자 · 읽기 원본 그대로)", async () => {
    const p = await seedPaper(db, { title: "Report" });
    const list = [entry("OpenAI", "S-ORG"), entry("Jane Doe", "S-1"), entry("John Roe", "S-2")];
    await writeS2Authors(db, p, list);
    await db.update(papers).set({ printedAffiliations: reading([0, 1]) }).where(eq(papers.id, p));
    const again = await writeS2Authors(db, p, list);
    expect(again.sequenceChanged).toBe(false);
    expect(await printedOf(p)).not.toBeNull();
  });
});

describe("writeS2Authors — 첫 쪽 읽기는 저자 목록에 기댈 때만 비운다", () => {
  async function seedWithOrgRow(printed: PrintedAffiliations): Promise<string> {
    // 규칙 이전에 들어온 꼴 — 0번이 "OpenAI" 행, 1번이 사람
    const p = await seedPaper(db, { title: "GPT" });
    const [org] = await db.insert(authors).values({ name: "OpenAI", slug: "openai", s2AuthorId: "S-ORG" }).returning({ id: authors.id });
    const [jane] = await db.insert(authors).values({ name: "Jane Doe", slug: "jane-doe", s2AuthorId: "S-1" }).returning({ id: authors.id });
    await db.insert(paperAuthors).values([{ paperId: p, authorId: org.id, position: 0 }, { paperId: p, authorId: jane.id, position: 1 }]);
    await db.update(papers).set({ printedAffiliations: printed }).where(eq(papers.id, p));
    return p;
  }

  it("팀 이름만 적힌 첫 쪽(대조 null · 위치 없음) — 팀 이름 자리를 빼고 번호를 당겨도 그대로", async () => {
    const p = await seedWithOrgRow(reading([]));
    const r = await writeS2Authors(db, p, [entry("OpenAI", "S-ORG"), entry("Jane Doe", "S-1")]);
    expect(r.sequenceChanged).toBe(true);
    expect((await rowsOf(p)).map((x) => [x.position, x.name])).toEqual([[0, "Jane Doe"]]);
    expect(await printedOf(p)).toEqual(reading([]));
  });

  it("저자 위치를 가리키는 읽기는 비운다(소속 읽기 잡이 새 번호로 다시 읽는다)", async () => {
    const p = await seedWithOrgRow(reading([1]));
    await writeS2Authors(db, p, [entry("OpenAI", "S-ORG"), entry("Jane Doe", "S-1")]);
    expect(await printedOf(p)).toBeNull();
  });

  it("readingDependsOnAuthors — 위치 · unassigned · 대조 true/false · 실패 기록이면 기댄다", () => {
    expect(readingDependsOnAuthors(reading([]))).toBe(false);
    expect(readingDependsOnAuthors(reading([0]))).toBe(true);
    expect(readingDependsOnAuthors({ ...reading([]), unassigned: [2] })).toBe(true);
    expect(readingDependsOnAuthors({ ...reading([]), authorListMatches: false })).toBe(true);
    expect(readingDependsOnAuthors({ v: 1, status: "failed", attempts: 1, at: "2026-11-15T00:00:00.000Z", error: "x" })).toBe(true);
  });
});

describe("harvestPaper — 재수확도 같은 자리를 탄다", () => {
  it("S2가 팀 이름을 0번 저자로 주면 그 자리는 빠지고 사람이 0번이다", async () => {
    const [p] = await db.insert(papers).values({ title: "옛 제목", s2Id: "s2-team" }).returning();
    const meta: PaperMeta = {
      s2Id: "s2-team", title: "Team Report", abstract: null, venue: null, publicationDate: "2024-01-01", arxivId: null,
      citationCount: 1, influentialCitationCount: 0, referenceCount: 0, fieldsOfStudy: [], tldr: null, doi: null, openAccessPdfUrl: null,
      publicationVenue: null,
      authors: [
        { name: "OpenAI", affiliation: null, affiliations: [], authorId: "S-ORG" },
        { name: "OpenAI John Roe", affiliation: null, affiliations: [], authorId: "S-2" },
      ],
    };
    await harvestPaper(db, { paper: vi.fn(async () => meta), references: vi.fn(async () => []), reception: vi.fn(async () => []), paceMs: 0 }, p.id);
    expect((await rowsOf(p.id)).map((x) => [x.position, x.name, x.listedName])).toEqual([[0, "John Roe", "OpenAI John Roe"]]);
    expect(await db.select().from(authors).where(eq(authors.s2AuthorId, "S-ORG"))).toEqual([]);
  });
});
