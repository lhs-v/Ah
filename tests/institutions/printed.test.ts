// tests/institutions/printed.test.ts — 첫 쪽 소속 읽기(기관 스펙 §15.3): 프롬프트·파서는 순수, 적용·실패 기록은 PGlite 실DB.
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { createTestDb, type TestDb } from "../helpers/db";
import * as schema from "@/db/schema";
import { PRINTED_KINDS, paperAuthors, papers } from "@/db/schema";
import {
  PRINTED_AUTHOR_LIST_MAX, PRINTED_FIRST_PAGE_MAX, applyPrintedRead, buildPrintedPrompt, parsePrintedAnswer, printedPositions,
  recordPrintedFailure, type ParsedPrinted, type PrintedExpect,
} from "@/institutions/printed";
import { replacePaperAuthors } from "@/ingest/paper-authors";
import { linkAuthor, seedAuthorRow, seedPaper } from "./fixture";

const inst = (over: Record<string, unknown> = {}) => ({
  name: "Princeton University", unit: null, printed: "1Princeton University", kind: "affiliation", authorPositions: [0], ...over,
});
const answer = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ hasInfo: true, authorListMatches: true, institutions: [inst()], unassigned: [], ...over });
/** 프롬프트에 실은 위치 0..5(빈 번호 없음). */
const L5 = [0, 1, 2, 3, 4, 5];

describe("parsePrintedAnswer — 답 하나를 읽는다(던지지 않는다)", () => {
  it("코드펜스·앞뒤 잡담 안의 객체를 읽고 이름·부속·원문을 다듬는다", () => {
    const body = answer({
      institutions: [
        inst({ name: "  University of Chicago ", unit: " ", printed: `  ${"x".repeat(150)}  `, authorPositions: [1] }),
        inst({ name: "Qwen Team", printed: "Qwen Team {team}", kind: "team", authorPositions: [] }), // 문자열 안 괄호는 세지 않는다
      ],
      unassigned: [2],
    });
    const r = parsePrintedAnswer(`Here is the reading.\n\`\`\`json\n${body}\n\`\`\`\nNote: {not json}`, L5);
    expect(r).toEqual({
      ok: true,
      value: {
        hasInfo: true, authorListMatches: true, unassigned: [2],
        institutions: [
          { name: "University of Chicago", unit: null, printed: "x".repeat(120), kind: "affiliation", authorPositions: [1] },
          { name: "Qwen Team", unit: null, printed: "Qwen Team {team}", kind: "team", authorPositions: [] },
        ],
      },
    });
  });

  it("authorListMatches null은 받고, unit 칸이 빠지면 null로 읽는다 · 비허용 이스케이프는 걷고 다시 읽는다", () => {
    const r = parsePrintedAnswer('{"hasInfo": true, "authorListMatches": null, "institutions": [{"name": "Kimi Team", "printed": "Kimi\\_Team", "kind": "team", "authorPositions": []}], "unassigned": []}', [0]);
    expect(r).toEqual({
      ok: true,
      value: { hasInfo: true, authorListMatches: null, unassigned: [], institutions: [{ name: "Kimi Team", unit: null, printed: "Kimi_Team", kind: "team", authorPositions: [] }] },
    });
  });

  it("첫 쪽의 PDF 글꼴 잔재(날 제어 문자 — 악센트 \\u0013)를 원문(printed)에 그대로 옮긴 답도 읽는다(노트와 같은 복구 한 벌 repairLlmJson)", () => {
    const r = parsePrintedAnswer(`{"hasInfo": true, "authorListMatches": null, "institutions": [{"name": "Universite de Montreal", "printed": "Universit\u0013e de Montr\u0013eal", "kind": "affiliation", "authorPositions": [0]}], "unassigned": []}`, [0]);
    expect(r).toMatchObject({ ok: true }); // 실패면 사유가 드러난다(JSON 파싱 실패)
    expect(r.ok && r.value.institutions[0].printed).toBe("Universit\u0013e de Montr\u0013eal");
  });

  it("종류 어휘 밖은 답 전체를 버린다", () => {
    const r = parsePrintedAnswer(answer({ institutions: [inst(), inst({ kind: "employer" })] }), L5);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("institutions[1] kind");
  });

  it("실은 위치 밖·정수 아닌 위치는 버리고 중복 제거·오름차순 — 답은 살린다(unassigned도 같다)", () => {
    const r = parsePrintedAnswer(answer({
      institutions: [inst({ authorPositions: [5, -1, 2, 2, 6, 99, 1.5, "3", null, 0] }), inst({ name: "MIT", authorPositions: [7, 8] })],
      unassigned: [4, 4, 6, 3, -2],
    }), L5);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.institutions.map((i) => i.authorPositions)).toEqual([[0, 2, 5], []]); // 다 걸러진 기관은 [] — 바이라인으로 남는다
    expect(r.value.unassigned).toEqual([3, 4]);
  });

  it("범위가 아니라 원소로 거른다 — 같은 저자 두 번으로 생긴 빈 번호(위치 1)는 어느 행도 아니라 버리고, 그 위치뿐인 기관은 [](바이라인)", () => {
    // 목록 0·2·3(위치 1이 빈 번호 — paper-authors.ts 중복 저자). 범위(0..3)로 걸렀다면 1이 남아 아무 행에도 안 붙고 그 기관이 사라진다.
    const listed = printedPositions([{ position: 3, name: "c" }, { position: 0, name: "a" }, { position: 2, name: "b" }]);
    expect(listed).toEqual([0, 2, 3]);
    const r = parsePrintedAnswer(answer({
      institutions: [inst({ authorPositions: [0, 1, 2] }), inst({ name: "Gap Lab", authorPositions: [1] })],
      unassigned: [1, 3],
    }), listed);
    expect(r.ok && r.value.institutions.map((i) => [i.name, i.authorPositions])).toEqual([["Princeton University", [0, 2]], ["Gap Lab", []]]);
    expect(r.ok && r.value.unassigned).toEqual([3]);
  });

  it("hasInfo는 형식만 본다 — 돌려주는 값은 읽은 기관에 논문 당시 종류가 하나라도 있나(엇갈린 답이 칩 옆에 '소속 없음'을 띄우지 않게)", () => {
    const hasInfoOf = (over: Record<string, unknown>) => {
      const r = parsePrintedAnswer(answer(over), L5);
      if (!r.ok) throw new Error(r.error);
      return r.value.hasInfo;
    };
    expect(hasInfoOf({ hasInfo: false })).toBe(true); // 기관(affiliation)을 적고 "없음"이라 한 답
    expect(hasInfoOf({ hasInfo: false, institutions: [inst({ kind: "team", authorPositions: [] })] })).toBe(true);
    expect(hasInfoOf({ hasInfo: true, institutions: [] })).toBe(false);
    expect(hasInfoOf({ hasInfo: true, institutions: [inst({ kind: "now_at" })] })).toBe(false); // "지금" 각주뿐 — 논문 당시 소속이 아니다
    expect(parsePrintedAnswer(answer({ hasInfo: null }), L5)).toMatchObject({ ok: false }); // 형식 검사는 그대로
  });

  it("실은 저자가 없으면(빈 목록) authorListMatches는 null — 답이 true·false를 말해도 · 칸은 여전히 필수", () => {
    for (const said of [true, false]) {
      const r = parsePrintedAnswer(answer({ authorListMatches: said, institutions: [inst({ authorPositions: [0] })], unassigned: [0] }), []);
      expect(r).toMatchObject({ ok: true, value: { authorListMatches: null, unassigned: [], institutions: [{ authorPositions: [] }] } });
    }
    expect(parsePrintedAnswer(JSON.stringify({ hasInfo: true, institutions: [], unassigned: [] }), [])).toMatchObject({ ok: false });
  });

  it("형식이 어긋나면 짧은 사유와 함께 버린다", () => {
    const cases: [string, string][] = [
      ["no json at all", "JSON 객체 없음"],
      ['{"hasInfo": true, ', "JSON 객체 없음"],
      ["{hasInfo: true}", "JSON 파싱 실패"],
      [answer({ hasInfo: "yes" }), "hasInfo"],
      [JSON.stringify({ hasInfo: true, institutions: [], unassigned: [] }), "authorListMatches"], // 필수 칸 — 빠지면 버린다
      [answer({ authorListMatches: "unknown" }), "authorListMatches"],
      [answer({ institutions: {} }), "institutions가 배열"],
      [answer({ unassigned: null }), "unassigned"],
      [answer({ institutions: ["Google"] }), "institutions[0] 객체가 아님"],
      [answer({ institutions: [inst({ name: "   " })] }), "institutions[0] name 없음"],
      [answer({ institutions: [inst({ name: "A".repeat(121) })] }), "120자 초과"],
      [answer({ institutions: [inst({ unit: 3 })] }), "unit"],
      [answer({ institutions: [inst({ printed: undefined })] }), "printed"],
      [answer({ institutions: [inst({ authorPositions: undefined })] }), "authorPositions"],
    ];
    for (const [text, needle] of cases) {
      const r = parsePrintedAnswer(text, L5);
      expect(r.ok, text).toBe(false);
      if (!r.ok) expect(r.error, text).toContain(needle);
    }
  });

  it("이름은 120자까지 받는다(trim 뒤 길이)", () => {
    const r = parsePrintedAnswer(answer({ institutions: [inst({ name: ` ${"A".repeat(120)} ` })] }), L5);
    expect(r.ok && r.value.institutions[0].name).toBe("A".repeat(120));
  });
});

describe("buildPrintedPrompt — 규칙 + DB 저자 목록(pos:name) + 첫 쪽", () => {
  const many = Array.from({ length: 70 }, (_, i) => ({ position: 69 - i, name: `Author ${69 - i}` })); // 역순으로 넘겨도 위치순으로 싣는다

  it("위치순 앞에서 PRINTED_AUTHOR_LIST_MAX명을 pos:name 줄로 싣고 끊긴 사실을 적는다", () => {
    const prompt = buildPrintedPrompt({ title: "SWE-bench", firstPage: "page", authors: many, authorCount: 70 });
    const lines = prompt.split("\n");
    expect(lines).toContain("0:Author 0");
    expect(lines).toContain(`${PRINTED_AUTHOR_LIST_MAX - 1}:Author ${PRINTED_AUTHOR_LIST_MAX - 1}`);
    expect(lines).not.toContain(`${PRINTED_AUTHOR_LIST_MAX}:Author ${PRINTED_AUTHOR_LIST_MAX}`);
    expect(lines.indexOf("0:Author 0")).toBeLessThan(lines.indexOf("1:Author 1"));
    expect(prompt).toContain(`${PRINTED_AUTHOR_LIST_MAX} of 70 authors`);
    expect(prompt).toContain(`stops at position ${PRINTED_AUTHOR_LIST_MAX - 1}; the other ${70 - PRINTED_AUTHOR_LIST_MAX} authors`);
    expect(prompt).toContain("Paper title (library record): SWE-bench");
  });

  it("첫 쪽은 PRINTED_FIRST_PAGE_MAX자에서 자른다", () => {
    const firstPage = `${"a".repeat(PRINTED_FIRST_PAGE_MAX - 1)}Z${"b".repeat(500)}TAIL`;
    const prompt = buildPrintedPrompt({ title: null, firstPage, authors: [{ position: 0, name: "Ada\nLovelace" }], authorCount: 1 });
    expect(prompt).toContain(`${"a".repeat(PRINTED_FIRST_PAGE_MAX - 1)}Z\n=== END FIRST PAGE TEXT ===`);
    expect(prompt).not.toContain("TAIL");
    expect(prompt).toContain(`(first ${PRINTED_FIRST_PAGE_MAX} characters)`);
    expect(prompt.split("\n")).toContain("0:Ada Lovelace"); // 이름 속 줄바꿈이 pos:name 줄을 깨지 않는다
    expect(prompt).toContain("(unknown)");
    expect(prompt).not.toContain("stops at position");
  });

  it("짧은 첫 쪽은 그대로 · 저자가 없으면 빈 목록이라고 적는다", () => {
    const prompt = buildPrintedPrompt({ title: "T", firstPage: "Qwen Team\nAbstract", authors: [], authorCount: 0 });
    expect(prompt).toContain("=== FIRST PAGE TEXT ===\nQwen Team\nAbstract\n=== END FIRST PAGE TEXT ===");
    expect(prompt).toContain("DB author list (pos:name): (empty");
  });

  it("종류 어휘 전부를 규칙이 설명하고 출력 형식이 그 어휘를 싣는다 · 팀 바이라인·저자 목록 일치 규칙이 있다", () => {
    const prompt = buildPrintedPrompt({ title: "T", firstPage: "p", authors: [], authorCount: 0 });
    for (const k of PRINTED_KINDS) expect(prompt).toContain(`- "${k}":`);
    expect(prompt).toContain(PRINTED_KINDS.map((k) => `"${k}"`).join(" | "));
    expect(prompt).toContain('"Qwen Team" -> "Qwen Team"');
    expect(prompt).toContain('"authorListMatches": true | false | null');
    expect(prompt).not.toMatch(/Read with offset|output path|Write ONE JSON array/i); // 시험의 파일 절차는 뺐다
  });

  it("printedPositions = 프롬프트에 실은 위치(위치순 앞 PRINTED_AUTHOR_LIST_MAX명 — 빈 번호는 그대로 빠진다) · 저자가 없으면 []", () => {
    expect(printedPositions(many)).toEqual(Array.from({ length: PRINTED_AUTHOR_LIST_MAX }, (_, i) => i));
    expect(printedPositions([{ position: 2, name: "b" }, { position: 0, name: "a" }])).toEqual([0, 2]);
    expect(printedPositions([])).toEqual([]);
    // 프롬프트 줄과 같은 목록이다
    const lines = buildPrintedPrompt({ title: "T", firstPage: "p", authors: many, authorCount: 70 }).split("\n");
    expect(printedPositions(many).every((p) => lines.includes(`${p}:Author ${p}`))).toBe(true);
  });
});

async function seedThreeAuthors(db: TestDb) {
  const paperId = await seedPaper(db, { title: "SWE-bench", date: "2023-10-10" });
  const other = await seedPaper(db, { title: "Other", date: "2023-01-01" });
  const ids = [await seedAuthorRow(db, "a0"), await seedAuthorRow(db, "a1"), await seedAuthorRow(db, "a2")];
  // 옛 S2 프로필 값이 들어 있던 행 — 적용이 위치로 덮고, 위치가 없는 행은 비워야 한다.
  await linkAuthor(db, paperId, ids[0], 0, "University of Washington");
  await linkAuthor(db, paperId, ids[1], 1, "Stanford University", ["Stanford University", "Google"]);
  await linkAuthor(db, paperId, ids[2], 2, "Mila");
  await linkAuthor(db, other, ids[0], 0, "University of Washington"); // 다른 논문의 행은 그대로
  return { paperId, other, ids };
}

const rowsOf = async (db: TestDb, paperId: string) =>
  (await db.select({ position: paperAuthors.position, affiliation: paperAuthors.affiliation, affiliations: paperAuthors.affiliations })
    .from(paperAuthors).where(eq(paperAuthors.paperId, paperId))).sort((a, b) => a.position - b.position);

const printedOf = async (db: TestDb, paperId: string) =>
  (await db.select({ v: papers.printedAffiliations }).from(papers).where(eq(papers.id, paperId)))[0].v;

const fetchedAtOf = async (db: TestDb, paperId: string) =>
  (await db.select({ at: papers.s2FetchedAt }).from(papers).where(eq(papers.id, paperId)))[0].at;

const LLM = { source: "llm" as const, model: "claude-test", readAt: new Date("2026-11-15T10:00:00.000Z") };
const PRINCETON_0 = { name: "Princeton University", unit: null, printed: "1Princeton University", kind: "affiliation" as const, authorPositions: [0] };
const ONE_READ: ParsedPrinted = { hasInfo: true, authorListMatches: true, unassigned: [], institutions: [PRINCETON_0] };

describe("applyPrintedRead — PGlite", () => {
  it("읽기 원본(promptVersion 포함)을 쓰고 저자 행을 위치로 다시 쓴다(now_at 제외 · 위치 없는 행은 [] / null · 다른 논문 무접촉)", async () => {
    const db = await createTestDb();
    const { paperId, other } = await seedThreeAuthors(db);
    const value: ParsedPrinted = {
      hasInfo: true, authorListMatches: true, unassigned: [2],
      institutions: [
        { name: "Princeton University", unit: "Princeton Language and Intelligence", printed: "1Princeton University", kind: "affiliation", authorPositions: [0, 1] },
        { name: "University of Chicago", unit: null, printed: "2University of Chicago", kind: "affiliation", authorPositions: [1] },
        { name: "Google DeepMind", unit: null, printed: "Now at Google DeepMind", kind: "now_at", authorPositions: [0] },
        { name: "Princeton NLP", unit: null, printed: "Princeton NLP", kind: "team", authorPositions: [] },
      ],
    };
    // 시험값처럼 형상 밖 칸이 붙어 와도 jsonb로 새지 않는다.
    expect(await applyPrintedRead(db, paperId, { ...value, confidence: "high" } as ParsedPrinted, { ...LLM, promptVersion: 7 }))
      .toEqual({ status: "applied", refetch: false });

    expect(await printedOf(db, paperId)).toEqual({
      v: 1, status: "read", source: "llm", readAt: "2026-11-15T10:00:00.000Z", model: "claude-test", promptVersion: 7,
      hasInfo: true, authorListMatches: true, unassigned: [2], institutions: value.institutions,
    });
    expect(await rowsOf(db, paperId)).toEqual([
      { position: 0, affiliation: "Princeton University", affiliations: ["Princeton University"] },
      { position: 1, affiliation: "Princeton University", affiliations: ["Princeton University", "University of Chicago"] },
      { position: 2, affiliation: null, affiliations: [] },
    ]);
    expect(await rowsOf(db, other)).toEqual([{ position: 0, affiliation: "University of Washington", affiliations: ["University of Washington"] }]);
    expect(await printedOf(db, other)).toBeNull();

    // 다시 읽으면(시험값 → 잡) 통째로 바뀐다 — 위치가 하나도 없으면 전 행이 빈다. dryrun은 promptVersion이 없다.
    await applyPrintedRead(db, paperId, { hasInfo: true, authorListMatches: null, unassigned: [], institutions: [value.institutions[3]] }, { source: "dryrun", model: null, readAt: LLM.readAt });
    expect((await rowsOf(db, paperId)).map((r) => [r.affiliation, r.affiliations])).toEqual([[null, []], [null, []], [null, []]]);
    const dry = await printedOf(db, paperId);
    expect(dry).toMatchObject({ status: "read", source: "dryrun", model: null, authorListMatches: null });
    expect(dry).not.toHaveProperty("promptVersion");
  });

  it("expect — 잠근 뒤 다시 대조해 저자 목록·저자 수가 바뀌었거나 그사이 읽혔으면 stale, 아무것도 쓰지 않는다 · 실패 기록 위에는 쓴다", async () => {
    const db = await createTestDb();
    const { paperId, ids } = await seedThreeAuthors(db);
    await db.update(papers).set({ s2Id: "S2-SWE", s2FetchedAt: new Date("2026-11-10T00:00:00Z") }).where(eq(papers.id, paperId));
    const expectNow: PrintedExpect = { authors: ids.map((authorId, position) => ({ position, authorId })), authorCount: 3 };
    const mismatch: ParsedPrinted = { ...ONE_READ, authorListMatches: false };
    const before = await rowsOf(db, paperId);

    // 저자 수만 다르다(앞 목록은 같고 목록 밖 저자가 바뀐 경우와 같은 갈래)
    expect(await applyPrintedRead(db, paperId, ONE_READ, LLM, { expect: { ...expectNow, authorCount: 4 } }))
      .toEqual({ status: "stale", reason: "저자 수 바뀜" });

    // 호출 사이 S2 재수확이 저자 순서를 바꿨다 — 답의 위치 0은 이제 다른 사람이다. 불일치 읽기·refetch를 줘도 s2_fetched_at까지 무접촉.
    await replacePaperAuthors(db, paperId, [ids[1], ids[0], ids[2]].map((authorId) => ({ authorId, s2AuthorId: null, s2Affiliations: [], listedName: "x" })));
    const swapped = await rowsOf(db, paperId);
    expect(await applyPrintedRead(db, paperId, mismatch, LLM, { expect: expectNow, refetchOnMismatch: true }))
      .toEqual({ status: "stale", reason: "저자 목록 바뀜" });
    expect(await printedOf(db, paperId)).toBeNull();
    expect(await rowsOf(db, paperId)).toEqual(swapped);
    expect(await fetchedAtOf(db, paperId)).toEqual(new Date("2026-11-10T00:00:00Z"));
    expect(swapped.map((r) => r.affiliation)).toEqual([before[1].affiliation, before[0].affiliation, before[2].affiliation]); // 교체는 같은 저자의 값을 옮겼다

    // 지금 목록으로 만든 expect는 통과한다 — 직전 실패 기록 위에도 쓴다(재시도 갈래)
    const expectSwapped: PrintedExpect = { authors: [ids[1], ids[0], ids[2]].map((authorId, position) => ({ position, authorId })), authorCount: 3 };
    expect(await recordPrintedFailure(db, paperId, "JSON 객체 없음", LLM.readAt)).toEqual({ attempts: 1, recorded: true });
    expect(await applyPrintedRead(db, paperId, ONE_READ, LLM, { expect: expectSwapped })).toEqual({ status: "applied", refetch: false });
    const first = await printedOf(db, paperId);
    expect(first).toMatchObject({ status: "read", model: "claude-test" });

    // 그사이 읽혔다(다른 회차·백필) — 같은 목록이어도 덮지 않는다
    expect(await applyPrintedRead(db, paperId, { ...ONE_READ, institutions: [] }, { ...LLM, model: "late" }, { expect: expectSwapped }))
      .toEqual({ status: "stale", reason: "그사이 읽힘" });
    expect(await printedOf(db, paperId)).toEqual(first);

    // 논문이 없으면(그사이 지워짐) stale
    expect(await applyPrintedRead(db, "00000000-0000-4000-8000-000000000000", ONE_READ, LLM)).toEqual({ status: "stale", reason: "논문 없음" });
  });

  it("논문 행을 먼저 잠근다 — 트랜잭션의 첫 문장이 papers … for update(replacePaperAuthors와 같은 순서: papers → paper_authors)", async () => {
    const base = await createTestDb();
    const { paperId, ids } = await seedThreeAuthors(base);
    // 같은 PGlite 위에 문장 기록기를 단 drizzle — 로거는 트랜잭션 세션에도 이어진다.
    const statements: string[] = [];
    const db = drizzle(base.$client, { schema, logger: { logQuery: (q) => { statements.push(q); } } });
    const expectNow: PrintedExpect = { authors: ids.map((authorId, position) => ({ position, authorId })), authorCount: 3 };
    expect(await applyPrintedRead(db, paperId, ONE_READ, LLM, { expect: expectNow })).toEqual({ status: "applied", refetch: false });
    expect(statements[0]).toMatch(/^select .* from "papers" where .* for update$/is);
    expect(statements.findIndex((s) => /paper_authors/.test(s))).toBeGreaterThan(0);
  });

  it("refetchOnMismatch — 저자 목록 불일치 읽기면 같은 트랜잭션에서 s2_fetched_at을 비운다(s2_id 있을 때만) · 저자 행은 전부 빈다(투영이 빈 지도)", async () => {
    const db = await createTestDb();
    const { paperId, ids } = await seedThreeAuthors(db);
    const FETCHED = new Date("2026-11-10T00:00:00Z");
    await db.update(papers).set({ s2Id: "S2-GAN", s2FetchedAt: FETCHED }).where(eq(papers.id, paperId));
    const expectNow: PrintedExpect = { authors: ids.map((authorId, position) => ({ position, authorId })), authorCount: 3 };
    const mismatch: ParsedPrinted = {
      hasInfo: true, authorListMatches: false, unassigned: [1],
      institutions: [PRINCETON_0, { name: "Université de Montréal", unit: null, printed: "Université de Montréal", kind: "affiliation", authorPositions: [1, 2] }],
    };

    // 바깥 트랜잭션이 되돌리면 읽기 원본과 s2_fetched_at이 함께 되돌아간다 — 한 트랜잭션(savepoint) 안의 한 문장이다.
    await expect(db.transaction(async (tx) => {
      expect(await applyPrintedRead(tx, paperId, mismatch, LLM, { expect: expectNow, refetchOnMismatch: true })).toEqual({ status: "applied", refetch: true });
      throw new Error("되돌림");
    })).rejects.toThrow("되돌림");
    expect(await printedOf(db, paperId)).toBeNull();
    expect(await fetchedAtOf(db, paperId)).toEqual(FETCHED);

    expect(await applyPrintedRead(db, paperId, mismatch, LLM, { expect: expectNow, refetchOnMismatch: true })).toEqual({ status: "applied", refetch: true });
    expect(await fetchedAtOf(db, paperId)).toBeNull();
    // 원본은 답 그대로(위치 포함) 남지만 저자 행은 위치를 믿지 않아 전부 빈다 — 옛 S2 값도 남지 않는다.
    expect(await printedOf(db, paperId)).toMatchObject({ status: "read", authorListMatches: false, institutions: mismatch.institutions });
    expect((await rowsOf(db, paperId)).map((r) => [r.affiliation, r.affiliations])).toEqual([[null, []], [null, []], [null, []]]);

    // refetch 아닌 경우: 손잡이 없음 · 일치 읽기 · s2_id 없음
    const noFlag = await seedPaper(db, { title: "flag 없음" });
    await db.update(papers).set({ s2Id: "S2-X", s2FetchedAt: FETCHED }).where(eq(papers.id, noFlag));
    expect(await applyPrintedRead(db, noFlag, mismatch, LLM)).toEqual({ status: "applied", refetch: false });
    expect(await fetchedAtOf(db, noFlag)).toEqual(FETCHED);
    const matched = await seedPaper(db, { title: "일치" });
    await db.update(papers).set({ s2Id: "S2-Y", s2FetchedAt: FETCHED }).where(eq(papers.id, matched));
    expect(await applyPrintedRead(db, matched, ONE_READ, LLM, { refetchOnMismatch: true })).toEqual({ status: "applied", refetch: false });
    expect(await fetchedAtOf(db, matched)).toEqual(FETCHED);
    const noS2 = await seedPaper(db, { title: "s2 없음" });
    await db.update(papers).set({ s2FetchedAt: FETCHED }).where(eq(papers.id, noS2));
    expect(await applyPrintedRead(db, noS2, mismatch, LLM, { refetchOnMismatch: true })).toEqual({ status: "applied", refetch: false });
    expect(await fetchedAtOf(db, noS2)).toEqual(FETCHED);
  });
});

describe("recordPrintedFailure — PGlite", () => {
  it("실패 기록은 직전 실패의 attempts + 1 · 사유는 300자 · 저자 행 무접촉 · 읽은 기록은 덮지 않는다(recorded false) · 논문이 없으면 무쓰기", async () => {
    const db = await createTestDb();
    const { paperId } = await seedThreeAuthors(db);
    const at = new Date("2026-11-15T11:00:00.000Z");
    expect(await recordPrintedFailure(db, paperId, "JSON 객체 없음", at)).toEqual({ attempts: 1, recorded: true });
    expect(await printedOf(db, paperId)).toEqual({ v: 1, status: "failed", attempts: 1, at: "2026-11-15T11:00:00.000Z", error: "JSON 객체 없음" });
    expect(await recordPrintedFailure(db, paperId, "e".repeat(400), at)).toEqual({ attempts: 2, recorded: true });
    expect(await recordPrintedFailure(db, paperId, "x", at)).toEqual({ attempts: 3, recorded: true });
    expect(await printedOf(db, paperId)).toMatchObject({ status: "failed", attempts: 3, error: "x" });

    const before = await rowsOf(db, paperId);
    await recordPrintedFailure(db, paperId, "e".repeat(400), at);
    expect(await printedOf(db, paperId)).toMatchObject({ attempts: 4, error: "e".repeat(300) });
    expect(await rowsOf(db, paperId)).toEqual(before);

    // 그사이 읽기가 섰다 — 실패로 덮으면 다시 대상이 되고 저자 행(첫 쪽 투영)과 원본이 갈린다.
    await applyPrintedRead(db, paperId, { hasInfo: false, authorListMatches: null, unassigned: [], institutions: [] }, { source: "llm", model: null, readAt: at });
    const read = await printedOf(db, paperId);
    expect(await recordPrintedFailure(db, paperId, "y", at)).toEqual({ attempts: 0, recorded: false });
    expect(await printedOf(db, paperId)).toEqual(read);

    expect(await recordPrintedFailure(db, "00000000-0000-4000-8000-000000000000", "z", at)).toEqual({ attempts: 0, recorded: false });
  });
});
