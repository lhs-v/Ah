// tests/institutions/printed-backfill.test.ts — 첫 쪽 소속 이행 백필(기관 스펙 §15.5 ②~⑤): 저자 목록 대조·시험값 변환은 순수,
// 적용은 PGlite 실DB(시험 파일 대신 같은 형상의 값을 넣는다). 무대는 "S2 프로필 문자열로 링크가 서 있던 서재"다 — GNMT에 Stanford가 섞인 꼴.
import { describe, it, expect } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, institutionAliases, institutions, paperAuthors, paperInstitutions, papers, type PrintedInstitution } from "@/db/schema";
import { applyPrintedRead } from "@/institutions/printed";
import {
  DRYRUN_READ_AT, acquireBackfillExclusive, dryrunToParsed, runPrintedBackfill, sameAuthorList,
  type AuthorSlot, type BackfillInput, type DryrunPaper,
} from "@/institutions/printed-backfill";
import { applySeedAliases } from "@/institutions/seed";
import { replacePaperAuthors } from "@/ingest/paper-authors";
import { cmpStr } from "@/lib/cmp";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution } from "./fixture";

describe("sameAuthorList — 지금 목록(위치 0~39) = 그때 목록", () => {
  const then: AuthorSlot[] = [[0, "Yonghui Wu"], [1, "Mike Schuster"], [3, "Zhifeng Chen"]]; // 빈 번호(2)가 있는 목록 — 대형 보고서 꼴

  it("위치와 이름이 순서대로 같으면 같다", () => {
    expect(sameAuthorList([[0, "Yonghui Wu"], [1, "Mike Schuster"], [3, "Zhifeng Chen"]], then)).toBe(true);
  });

  it("이름(표기 변형도)·위치·순서·길이 중 하나라도 다르면 다르다", () => {
    expect(sameAuthorList([[0, "Yonghui Wu"], [1, "M. Schuster"], [3, "Zhifeng Chen"]], then)).toBe(false);
    expect(sameAuthorList([[0, "Yonghui Wu"], [1, "Mike Schuster"], [2, "Zhifeng Chen"]], then)).toBe(false); // 빈 번호가 메워짐
    expect(sameAuthorList([[1, "Mike Schuster"], [0, "Yonghui Wu"], [3, "Zhifeng Chen"]], then)).toBe(false);
    expect(sameAuthorList([...then, [4, "Quoc V. Le"]], then)).toBe(false); // 뒤에 저자가 붙음
    expect(sameAuthorList(then.slice(0, 2), then)).toBe(false);
    expect(sameAuthorList([], then)).toBe(false); // 논문·저자 행이 없어짐
  });
});

describe("dryrunToParsed — 시험 읽기 한 편 → 잡의 읽기 값(잡의 파서를 그대로 지난다)", () => {
  const listed: AuthorSlot[] = [[0, "A"], [1, "B"], [3, "C"]]; // 빈 번호 2 · 마지막 위치 3

  it("hasInfo true · authorListMatches null · unassigned = authorsWithoutAffiliation · 형상 밖 칸은 떨어지고 위치는 그때 목록에 있던 위치만", () => {
    const row = {
      paperId: "p", hasAffiliationInfo: true, confidence: "high", note: "ICML-style footnote",
      institutions: [
        { name: " Google ", unit: "Google Brain", printed: "1Google Brain", kind: "affiliation", authorPositions: [3, 0, 0, 4, 39], extra: 1 },
        { name: "Qwen Team", unit: "", printed: "Qwen Team", kind: "team", authorPositions: [] },
      ],
      authorsWithoutAffiliation: [1, 39],
    } as DryrunPaper;
    expect(dryrunToParsed(row, listed)).toEqual({
      ok: true,
      value: {
        hasInfo: true, authorListMatches: null, unassigned: [1],
        institutions: [
          { name: "Google", unit: "Google Brain", printed: "1Google Brain", kind: "affiliation", authorPositions: [0, 3] },
          { name: "Qwen Team", unit: null, printed: "Qwen Team", kind: "team", authorPositions: [] },
        ],
      },
    });
  });

  it("종류 어휘 밖(employer)은 그 편 전체를 버린다 · 칸이 빠져도 버린다", () => {
    const bad = dryrunToParsed({
      paperId: "p", hasAffiliationInfo: true, authorsWithoutAffiliation: [],
      institutions: [
        { name: "Google", unit: null, printed: "Google", kind: "affiliation", authorPositions: [0] },
        { name: "Google", unit: null, printed: "Google", kind: "employer", authorPositions: [1] },
      ],
    }, listed);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain("institutions[1] kind");
    const noList = dryrunToParsed({ paperId: "p", hasAffiliationInfo: true, institutions: [], authorsWithoutAffiliation: undefined }, listed);
    expect(noList.ok).toBe(false);
    if (!noList.ok) expect(noList.error).toContain("unassigned");
  });
});

// ── PGlite 무대 ──────────────────────────────────────────────────────────────────────────────

/** 논문 id를 정해 넣는다 — ② "첫 행 = 논문 id 순"을 넣은 순서와 갈라 보려고. 끝 두 자리가 번호다. */
const PID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;

async function paperAt(db: TestDb, n: number, title: string, org: string | null = null): Promise<string> {
  await db.insert(papers).values({ id: PID(n), title, status: "ready", org });
  return PID(n);
}

async function authorNamed(db: TestDb, slug: string, name: string, s2: string[] = []): Promise<string> {
  const id = await seedAuthorRow(db, slug, { name });
  if (s2.length > 0) await db.update(authors).set({ s2Affiliations: s2 }).where(eq(authors.id, id));
  return id;
}

const inst = (name: string, authorPositions: number[], kind = "affiliation", unit: string | null = null) =>
  ({ name, unit, printed: name, kind, authorPositions });

/**
 * 옛 서재 — 저자 행에 S2 프로필 문자열이 들어 있고 링크는 그것으로 서 있다(씨앗 적용 1회). 논문 일곱:
 *   01 GNMT(목록 같음 · 위치 40 저자는 대조 밖) · 02 목록이 바뀜 · 03 첫 쪽에 소속 없음 · 04 종류 어휘 밖 · 05 Qwen Team 바이라인(목록 같음) ·
 *   06 시험에 없는 논문(papers.org Google) · 07 잡이 이미 읽은 논문(source llm — 행은 첫 쪽 투영 Harvard).
 */
async function seedOldLibrary(db: TestDb) {
  const wu = await authorNamed(db, "wu", "Yonghui Wu");
  const schuster = await authorNamed(db, "schuster", "Mike Schuster", ["Google Profile"]); // 이미 S2 프로필 값이 있는 저자
  const ext = await authorNamed(db, "ext", "Extra Author");
  const lee = await authorNamed(db, "lee", "Kenton Lee");
  const noInfo = await authorNamed(db, "no-info", "No Info Author");
  const invalid = await authorNamed(db, "invalid", "Invalid Author");
  const bai = await authorNamed(db, "bai", "Jinze Bai");
  const outsider = await authorNamed(db, "outsider", "Outside Author");
  const llm = await authorNamed(db, "llm", "Llm Author");

  // 02를 먼저 넣는다 — wu의 S2 값은 넣은 순서가 아니라 가장 최근 수확 논문(02 — s2_fetched_at이 더 늦다)의 행이어야 한다.
  const changed = await paperAt(db, 2, "Changed List");
  const gnmt = await paperAt(db, 1, "GNMT");
  await db.update(papers).set({ s2FetchedAt: new Date("2026-11-01T00:00:00Z") }).where(eq(papers.id, gnmt));
  await db.update(papers).set({ s2FetchedAt: new Date("2026-11-10T00:00:00Z") }).where(eq(papers.id, changed));
  await linkAuthor(db, changed, wu, 0, "Different S2");
  await linkAuthor(db, changed, lee, 1, "University of Washington");
  await linkAuthor(db, gnmt, wu, 0, "Stanford University"); // 2016년 Google 논문에 붙은 저자 프로필 값
  await linkAuthor(db, gnmt, schuster, 1, "Google");
  await linkAuthor(db, gnmt, ext, 40, "Google"); // 시험이 실은 범위(0~39) 밖
  await linkAuthor(db, await paperAt(db, 3, "No Info"), noInfo, 0, "Stanford University");
  await linkAuthor(db, await paperAt(db, 4, "Invalid Kind"), invalid, 0, "Google");
  const qwen = await paperAt(db, 5, "Qwen3");
  await linkAuthor(db, qwen, bai, 0, "Alibaba Group");
  await linkAuthor(db, await paperAt(db, 6, "Outside", "Google"), outsider, 0, "Stanford University");
  const llmPaper = await paperAt(db, 7, "Read By Job");
  await linkAuthor(db, llmPaper, llm, 0, null);
  const harvard: PrintedInstitution = { name: "Harvard University", unit: null, printed: "1Harvard University", kind: "affiliation", authorPositions: [0] };
  await applyPrintedRead(db, llmPaper, { hasInfo: true, authorListMatches: true, unassigned: [], institutions: [harvard] },
    { source: "llm", model: "claude-test", readAt: new Date("2026-11-15T12:00:00Z") });

  await applySeedAliases(db); // 옛 링크(S2 문자열 기준)
  // Qwen Team = 별도 기관 + 상위 Alibaba(§15.4) — 원장에는 사람이 접어 둔 행.
  const [alibaba] = await db.select({ id: institutions.id }).from(institutions).where(eq(institutions.slug, "alibaba"));
  const qwenTeam = await seedInstitution(db, "qwen-team", { name: "Qwen Team", parentId: alibaba.id });
  await seedAlias(db, "Qwen Team", qwenTeam, { source: "manual", layer: "paper_byline" });
  // 프로필이 있는 기관 둘 — Stanford는 옛 링크(S2 문자열)로 쓴 절이 있다(링크가 바뀐다 → 갱신 요청), Harvard는 링크가 그대로다.
  await db.update(institutions).set({ profileCheckedAt: new Date("2026-10-01T00:00:00Z"), verifyAttempts: 2 })
    .where(inArray(institutions.slug, ["stanford-university", "harvard-university"]));

  const dryrun = (paperId: string, institutions: unknown[], over: Partial<DryrunPaper> = {}) =>
    ({ paperId, hasAffiliationInfo: true, institutions, authorsWithoutAffiliation: [], confidence: "high", note: "n", ...over }) as DryrunPaper;
  const input: BackfillInput = {
    papers: [
      dryrun(qwen, [inst("Qwen Team", [], "team"), { ...inst("Zzz Printed Lab", [0, 7]), printed: "1Zzz Printed Lab" }]),
      dryrun(gnmt, [inst("Google", [0, 1], "affiliation", "Google Brain"), { ...inst("Google DeepMind", [1], "now_at"), printed: "Now at Google DeepMind" }],
        { authorsWithoutAffiliation: [1, 9] }),
      dryrun(changed, [inst("Google", [0, 1])]),
      dryrun(PID(3), [], { hasAffiliationInfo: false }),
      dryrun(PID(4), [inst("Google", [0], "employer")]),
      dryrun(llmPaper, [inst("Google", [0])]),
    ],
    authorsAtExport: {
      [gnmt]: { authors: [[0, "Yonghui Wu"], [1, "Mike Schuster"]] },
      [changed]: { authors: [[0, "Yonghui Wu"], [1, "Someone Else"]] },
      [PID(3)]: { authors: [[0, "No Info Author"]] },
      [PID(4)]: { authors: [[0, "Invalid Author"]] },
      [qwen]: { authors: [[0, "Jinze Bai"]] },
      [llmPaper]: { authors: [[0, "Llm Author"]] },
    },
  };
  return { input, a: { wu, schuster, ext, lee, noInfo, invalid, bai, outsider, llm } };
}

/** 이행이 닿는 칸 전부 — 셈만이 쓰지 않았는지, 두 번 돌린 결과가 같은지 본다. */
async function snapshot(db: TestDb) {
  return {
    printed: await db.select({ id: papers.id, v: papers.printedAffiliations }).from(papers).orderBy(papers.id),
    rows: await db.select().from(paperAuthors).orderBy(paperAuthors.paperId, paperAuthors.position),
    s2: await db.select({ id: authors.id, v: authors.s2Affiliations }).from(authors).orderBy(authors.id),
    links: await db.select().from(paperInstitutions).orderBy(paperInstitutions.paperId, paperInstitutions.institutionId),
    aliases: await db.select().from(institutionAliases).orderBy(institutionAliases.raw),
    institutions: await db.select().from(institutions).orderBy(institutions.slug),
  };
}

/** 링크 한 줄 = "논문번호 기관slug via 저자수". */
async function linkLines(db: TestDb): Promise<string[]> {
  const rows = await db
    .select({ paperId: paperInstitutions.paperId, slug: institutions.slug, via: paperInstitutions.via, n: paperInstitutions.authorCount })
    .from(paperInstitutions)
    .innerJoin(institutions, eq(institutions.id, paperInstitutions.institutionId));
  return rows.map((r) => `${r.paperId.slice(-2)} ${r.slug} ${r.via} ${r.n}`).sort(cmpStr);
}

const rowsOf = async (db: TestDb, paperId: string) =>
  db.select({ position: paperAuthors.position, affiliation: paperAuthors.affiliation, affiliations: paperAuthors.affiliations })
    .from(paperAuthors).where(eq(paperAuthors.paperId, paperId)).orderBy(paperAuthors.position);

const printedOf = async (db: TestDb, paperId: string) =>
  (await db.select({ v: papers.printedAffiliations }).from(papers).where(eq(papers.id, paperId)))[0].v;

const s2Of = async (db: TestDb, authorId: string) =>
  (await db.select({ v: authors.s2Affiliations }).from(authors).where(eq(authors.id, authorId)))[0].v;

const FIRST_COUNTS = {
  firstRun: true, movedS2: 7, clearedRows: 9, applied: 2, skippedChanged: 1, skippedNoInfo: 1, skippedInvalid: 1, skippedRead: 1,
};
const NOW = new Date("2026-11-15T12:30:00Z");

describe("runPrintedBackfill — PGlite(이행 ⓐ~ⓔ)", () => {
  it("셈만(기본)은 같은 트랜잭션을 되감아 쓰지 않고, 씨앗·이후 링크·갱신 요청까지 적용과 같은 값을 낸다", async () => {
    const db = await createTestDb();
    const { input } = await seedOldLibrary(db);
    const before = await snapshot(db);

    const r = await runPrintedBackfill(db, input, { apply: false, now: NOW });

    expect(await snapshot(db)).toEqual(before);
    const [stanford] = await db.select().from(institutions).where(eq(institutions.slug, "stanford-university"));
    expect(stanford.profileRefreshRequestedAt).toBeNull(); // 갱신 요청도 되감겼다
    expect(r).toMatchObject({ ...FIRST_COUNTS, links: { before: { author_affiliation: 8, paper_org: 0, paper_byline: 0 } } });
    const applied = await runPrintedBackfill(db, input, { apply: true, now: NOW });
    const { skipped: s1, ...dry } = r;
    const { skipped: s2, ...wet } = applied;
    expect(wet).toEqual(dry);
    expect(s2).toEqual(s1);
  });

  it("적용: S2 문자열은 저자에게 · 저자 행은 첫 쪽 소속으로 · 목록이 같은 논문만 dryrun 원본 · 씨앗·재구축 — 두 번 돌려도 같은 상태", async () => {
    const db = await createTestDb();
    const { input, a } = await seedOldLibrary(db);
    expect(await linkLines(db)).toEqual([
      "01 google author_affiliation 2", "01 stanford-university author_affiliation 1", "02 university-of-washington author_affiliation 1",
      "03 stanford-university author_affiliation 1", "04 google author_affiliation 1", "05 alibaba author_affiliation 1",
      "06 stanford-university author_affiliation 1", "07 harvard-university author_affiliation 1",
    ]);

    const r = await runPrintedBackfill(db, input, { apply: true, now: NOW });

    expect(r).toMatchObject({
      ...FIRST_COUNTS,
      profileRefresh: ["stanford-university"],
      seed: { institutions: 0, aliases: { rule: 0, pending: 1 }, links: 4 },
      links: { before: { author_affiliation: 8, paper_org: 0, paper_byline: 0 }, after: { author_affiliation: 2, paper_org: 1, paper_byline: 1 } },
    });
    expect(r.skipped).toEqual({
      changed: [PID(2)], noInfo: [PID(3)], invalid: [{ paperId: PID(4), error: expect.stringContaining("kind") }], read: [PID(7)],
    });

    // ⓐ 빈 칸 저자에게만, 가장 최근 수확 논문의 행(02 — s2_fetched_at이 01보다 늦다) · 읽은 논문(07)의 첫 쪽 이름은 옮기지 않는다
    expect(await s2Of(db, a.wu)).toEqual(["Different S2"]);
    expect(await s2Of(db, a.schuster)).toEqual(["Google Profile"]);
    expect(await s2Of(db, a.ext)).toEqual(["Google"]);
    expect(await s2Of(db, a.lee)).toEqual(["University of Washington"]);
    expect(await s2Of(db, a.bai)).toEqual(["Alibaba Group"]);
    expect(await s2Of(db, a.llm)).toEqual([]);

    // ③④ 저자 행 — 01·05는 첫 쪽 투영(now_at 제외 · 대조 밖 위치 40은 빈 칸), 나머지 S2 값은 비고, 07은 그대로
    expect(await rowsOf(db, PID(1))).toEqual([
      { position: 0, affiliation: "Google", affiliations: ["Google"] },
      { position: 1, affiliation: "Google", affiliations: ["Google"] },
      { position: 40, affiliation: null, affiliations: [] },
    ]);
    expect(await rowsOf(db, PID(5))).toEqual([{ position: 0, affiliation: "Zzz Printed Lab", affiliations: ["Zzz Printed Lab"] }]);
    for (const n of [2, 3, 4, 6]) {
      expect((await rowsOf(db, PID(n))).every((x) => x.affiliation === null && x.affiliations.length === 0), `논문 ${n}`).toBe(true);
      expect(await printedOf(db, PID(n)), `논문 ${n}`).toBeNull(); // 잡이 읽는다
    }
    expect(await rowsOf(db, PID(7))).toEqual([{ position: 0, affiliation: "Harvard University", affiliations: ["Harvard University"] }]);

    // ④ 읽기 원본 — 형상 밖 칸(confidence·note) 없이, 위치는 그때 목록 안으로(01: 9 → 걸러짐 · 05: 7 → 걸러짐)
    expect(await printedOf(db, PID(1))).toEqual({
      v: 1, status: "read", source: "dryrun", readAt: DRYRUN_READ_AT.toISOString(), model: null,
      hasInfo: true, authorListMatches: null, unassigned: [1],
      institutions: [
        { name: "Google", unit: "Google Brain", printed: "Google", kind: "affiliation", authorPositions: [0, 1] },
        { name: "Google DeepMind", unit: null, printed: "Now at Google DeepMind", kind: "now_at", authorPositions: [1] },
      ],
    });
    expect(await printedOf(db, PID(5))).toMatchObject({
      source: "dryrun",
      institutions: [
        { name: "Qwen Team", unit: null, printed: "Qwen Team", kind: "team", authorPositions: [] },
        { name: "Zzz Printed Lab", unit: null, printed: "1Zzz Printed Lab", kind: "affiliation", authorPositions: [0] },
      ],
    });
    expect(await printedOf(db, PID(7))).toMatchObject({ source: "llm", model: "claude-test", institutions: [{ name: "Harvard University" }] });

    // ⑤ 씨앗(새 인쇄 이름은 pending) + 재구축 — Stanford는 GNMT에서 빠지고, Qwen Team은 바이라인, 06은 저자 링크가 없어 papers.org
    const [lab] = await db.select().from(institutionAliases).where(eq(institutionAliases.raw, "Zzz Printed Lab"));
    expect(lab).toMatchObject({ source: "pending", layer: "author_affiliation", institutionId: null });
    expect(await linkLines(db)).toEqual([
      "01 google author_affiliation 2", "05 qwen-team paper_byline 0", "06 google paper_org 0", "07 harvard-university author_affiliation 1",
    ]);

    // ⓔ 링크가 바뀐 프로필 기관만 갱신 요청(refresh API와 같은 두 칸) — Harvard는 링크가 그대로라 손대지 않는다
    const prof = async (slug: string) => (await db.select().from(institutions).where(eq(institutions.slug, slug)))[0];
    expect(await prof("stanford-university")).toMatchObject({ profileRefreshRequestedAt: NOW, verifyAttempts: 0 });
    expect(await prof("harvard-university")).toMatchObject({ profileRefreshRequestedAt: null, verifyAttempts: 2 });

    // 다시 돌려도 같은 상태 — 첫 실행이 아니라 ⓐⓑ는 건너뛰고 ⓒ는 같은 값을 다시 쓴다, 링크가 그대로라 갱신 요청도 없다
    const once = await snapshot(db);
    const again = await runPrintedBackfill(db, input, { apply: true, now: NOW });
    expect(await snapshot(db)).toEqual(once);
    expect(again).toMatchObject({
      firstRun: false, profileRefresh: [], movedS2: 0, clearedRows: 0, applied: 2, skippedChanged: 1, skippedNoInfo: 1, skippedInvalid: 1, skippedRead: 1,
      seed: { institutions: 0, aliases: { rule: 0, pending: 0 }, links: 4 },
      links: { before: r.links.after, after: r.links.after },
    });
  });

  it("새 코드가 저자 순서를 바꾼 뒤 다시 돌려도 첫 쪽 이름이 S2 프로필 칸으로 새지 않는다(ⓐⓑ는 첫 실행에만)", async () => {
    const db = await createTestDb();
    const { input, a } = await seedOldLibrary(db);
    await runPrintedBackfill(db, input, { apply: true, now: NOW });
    // 재수확이 GNMT 앞에 저자를 하나 끼운다 — 새 코드의 저자 행 교체는 첫 쪽 값을 옮기고 읽기 원본을 비운다.
    const ext2 = await authorNamed(db, "ext2", "Prepended Author");
    await replacePaperAuthors(db, PID(1), [
      { authorId: ext2, s2AuthorId: null, s2Affiliations: [], listedName: "Prepended Author" },
      { authorId: a.wu, s2AuthorId: null, s2Affiliations: [], listedName: "Yonghui Wu" },
      { authorId: a.schuster, s2AuthorId: null, s2Affiliations: [], listedName: "Mike Schuster" },
    ]);
    expect(await printedOf(db, PID(1))).toBeNull();
    const carried = await rowsOf(db, PID(1));

    const r = await runPrintedBackfill(db, input, { apply: true, now: NOW });

    expect(r).toMatchObject({ firstRun: false, movedS2: 0, clearedRows: 0, skippedChanged: 2 });
    expect(r.skipped.changed).toContain(PID(1)); // 목록이 바뀌었다 — 잡이 다시 읽는다
    expect(await s2Of(db, a.wu)).toEqual(["Different S2"]); // 옮겨 둔 첫 쪽 이름(Google)이 프로필 칸으로 가지 않았다
    expect(await rowsOf(db, PID(1))).toEqual(carried); // 옮겨 둔 첫 쪽 값도 그대로
  });

  it("acquireBackfillExclusive — 러너 잠금을 이 연결로 쥔다(같은 세션은 다시 얻는다) · 다른 앱 연결이 없으면 통과", async () => {
    const db = await createTestDb();
    expect(await acquireBackfillExclusive(db)).toEqual({ ok: true });
    expect(await acquireBackfillExclusive(db)).toEqual({ ok: true });
  });

  it("같은 논문이 두 번 든 입력은 아무것도 쓰지 않고 멈춘다", async () => {
    const db = await createTestDb();
    const { input } = await seedOldLibrary(db);
    const before = await snapshot(db);
    const dup: BackfillInput = { ...input, papers: [...input.papers, input.papers[1]] };
    await expect(runPrintedBackfill(db, dup, { apply: true })).rejects.toThrow("두 번");
    expect(await snapshot(db)).toEqual(before);
  });
});
