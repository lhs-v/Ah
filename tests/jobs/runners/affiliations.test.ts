/**
 * affiliations 잡 러너(기관 스펙 §15.3) — PGlite + 가짜 LLM(실 호출 0). 프롬프트·파서·적용의 뜻은 tests/institutions/printed.test.ts가 지키고,
 * 여기서는 배선을 본다: 대상 술어(hasWork = 회차 선별 — 인입 앞단이 도는 논문은 빠진다) · 좋은 답 적용(source llm · model = 답한 공급자 라벨 ·
 * promptVersion) · 못 읽은 답 = 실패 기록(attempts+1, PRINTED_MAX_ATTEMPTS회면 더 안 고른다) · 호출 사이 저자 목록이 바뀌면 stale(쓰지 않고
 * 시도로 안 센다) · 저자 목록 다름 → s2_fetched_at null · 씨앗 적용은 읽기를 적용할 때마다 · 회차 크기 = min(perHour, 링 잔여) · 한도 blocked ·
 * 호출 실패는 시도로 세지 않고 단위 억제(연속 CALL_FAIL_STOP회면 회차를 멈춘다).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { asc, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../helpers/db";
import {
  authors, ingestJobs, institutionAliases, institutions, jobUnitFailures, paperAuthors, paperInstitutions, papers, type PrintedAffiliations,
} from "@/db/schema";
import { PRINTED_AUTHOR_LIST_MAX, PRINTED_MAX_ATTEMPTS, PRINTED_PROMPT_VERSION } from "@/institutions/printed";
import { PRINTED_MIN_FIRST_PAGE } from "@/institutions/printed-shape";
import { replacePaperAuthors } from "@/ingest/paper-authors";
import { LimitError, ProviderPausedError } from "@/notes/llm-limit";
import { CALL_FAIL_STOP, countAffiliationTargets, createAffiliationsRunners } from "@/jobs/runners/affiliations";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import { escalating, jobPolicy, mkCtx, noUsage, reply, scriptedLlm } from "./ctx-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); clearUnitCooldowns(); });

const NOW = new Date("2026-11-15T12:00:00Z");
const FETCHED = new Date("2026-11-10T00:00:00Z");
const PAGE = [
  "SWE-bench: Can Language Models Resolve Real-World GitHub Issues?",
  "Carlos E. Jimenez*1 John Yang*2",
  "1Princeton University 2Stanford University",
  "Abstract. ".repeat(30),
].join("\n");

let slugN = 0;
/** 논문 한 편 + 저자(위치순 — 옛 S2 프로필 값이 든 행). 첫 쪽 기본은 200자 넘는 쪽, s2_fetched_at은 채워 둔다(비워지는지 보려고). */
async function seedPaper(over: {
  title?: string; firstPage?: string | null; s2Id?: string | null; createdAt?: Date; printed?: PrintedAffiliations | null; authors?: string[];
} = {}): Promise<string> {
  const [p] = await db.insert(papers).values({
    title: over.title ?? "SWE-bench", status: "ready", firstPage: over.firstPage === undefined ? PAGE : over.firstPage,
    s2Id: over.s2Id ?? null, createdAt: over.createdAt ?? new Date("2026-11-01T00:00:00Z"),
    printedAffiliations: over.printed ?? null, s2FetchedAt: FETCHED,
  }).returning({ id: papers.id });
  for (const [i, name] of (over.authors ?? ["Carlos E. Jimenez", "John Yang"]).entries()) {
    const [a] = await db.insert(authors).values({ name, slug: `author-${++slugN}` }).returning({ id: authors.id });
    await db.insert(paperAuthors).values({
      paperId: p.id, authorId: a.id, position: i, affiliation: "University of Washington", affiliations: ["University of Washington"],
    });
  }
  return p.id;
}

const failedRecord = (attempts: number): PrintedAffiliations => ({ v: 1, status: "failed", attempts, at: "2026-11-14T00:00:00.000Z", error: "x" });
const READ: PrintedAffiliations = {
  v: 1, status: "read", source: "dryrun", readAt: "2026-11-15T00:00:00.000Z", model: null,
  hasInfo: true, authorListMatches: true, unassigned: [], institutions: [],
};

const inst = (name: string, authorPositions: number[], kind = "affiliation") => ({ name, unit: null, printed: name, kind, authorPositions });
const answer = (over: Record<string, unknown> = {}) => JSON.stringify({
  hasInfo: true, authorListMatches: true, unassigned: [],
  institutions: [inst("Princeton University", [0]), inst("Stanford University", [1])], ...over,
});

/** 씨앗 적용은 가짜(부른 횟수만 센다 · seedFails(n) = n번째 부름이 던지나) — 실전 씨앗 적용은 맨 아래 한 테스트가 본다.
 *  v1 쪽 받기도 가짜 — 이 파일의 첫 쪽(PAGE)에는 arXiv 스탬프가 없어 불리면 안 된다(v1 길은 affiliations-v1.test.ts). */
function runners(opts: { seedFails?: (n: number) => boolean } = {}) {
  let seeded = 0;
  const r = createAffiliationsRunners({
    seed: async () => {
      seeded++;
      if (opts.seedFails?.(seeded)) throw new Error("씨앗 고장");
      return { institutions: 0, aliases: { rule: 1, pending: 2 }, links: 3 };
    },
    now: () => NOW,
    fetchV1: async () => { throw new Error("v1 받기가 불리면 안 되는 경로"); },
  });
  return { r, seeded: () => seeded };
}

/** 그 논문의 저자 id(위치순) — 경합 테스트가 목록을 갈아 끼울 때 쓴다. */
const authorIdsOf = async (id: string) =>
  (await db.select({ authorId: paperAuthors.authorId }).from(paperAuthors).where(eq(paperAuthors.paperId, id)).orderBy(asc(paperAuthors.position)))
    .map((r) => r.authorId);

const printedOf = async (id: string) => (await db.select({ v: papers.printedAffiliations }).from(papers).where(eq(papers.id, id)))[0].v;
const rowsOf = async (id: string) =>
  (await db.select({ position: paperAuthors.position, affiliation: paperAuthors.affiliation, affiliations: paperAuthors.affiliations })
    .from(paperAuthors).where(eq(paperAuthors.paperId, id)).orderBy(asc(paperAuthors.position)));
const fetchedAtOf = async (id: string) => (await db.select({ at: papers.s2FetchedAt }).from(papers).where(eq(papers.id, id)))[0].at;
/** 프롬프트가 실은 논문 — 서재 기록 제목 줄로 가린다. */
const titleOf = (prompt: string) => /Paper title \(library record\): (.*)/.exec(prompt)?.[1];

describe("affiliations 잡 — 대상", () => {
  it(`hasWork = 대상 수 — 첫 쪽 ${PRINTED_MIN_FIRST_PAGE}자 이상 ∧ (안 읽음 ∨ 실패 기록 attempts < ${PRINTED_MAX_ATTEMPTS}) · 읽은 논문·짧은 첫 쪽·첫 쪽 없음·시도 상한은 빠진다`, async () => {
    const { r } = runners();
    const ctx = mkCtx(db, "affiliations");
    expect(await r.hasWork(ctx)).toBe(0);
    await seedPaper({ title: "안 읽음" });
    await seedPaper({ title: "한 번 실패", printed: failedRecord(PRINTED_MAX_ATTEMPTS - 1) });
    await seedPaper({ title: "경계", firstPage: "x".repeat(PRINTED_MIN_FIRST_PAGE) });
    await seedPaper({ title: "시도 상한", printed: failedRecord(PRINTED_MAX_ATTEMPTS) });
    await seedPaper({ title: "읽음", printed: READ });
    await seedPaper({ title: "짧은 첫 쪽", firstPage: "x".repeat(PRINTED_MIN_FIRST_PAGE - 1) });
    await seedPaper({ title: "첫 쪽 없음", firstPage: null });
    expect(await r.hasWork(ctx)).toBe(3);

    // 회차 선별도 같은 술어 — 세 편만 묻는다.
    const llm = scriptedLlm(reply(answer()));
    const res = await r.runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn }));
    expect(llm.calls.map((c) => titleOf(c.prompt)).sort()).toEqual(["경계", "안 읽음", "한 번 실패"].sort());
    expect(res).toMatchObject({ status: "ok", unitCount: 3, counters: { read: 3 } });
    expect(await r.hasWork(ctx)).toBe(0);
  });

  it("회차 크기 = min(perHour, 링 잔여) · 수동은 perHour 그대로(링 무시) · 새 논문(created_at 내림차순) 먼저", async () => {
    await seedPaper({ title: "11-01", createdAt: new Date("2026-11-01T00:00:00Z") });
    await seedPaper({ title: "11-03", createdAt: new Date("2026-11-03T00:00:00Z") });
    await seedPaper({ title: "11-02", createdAt: new Date("2026-11-02T00:00:00Z") });
    const { r } = runners();
    const policy = jobPolicy("affiliations", { perHour: 2 });

    const one = scriptedLlm(reply(answer()));
    expect(await r.runRound!(mkCtx(db, "affiliations", { callLlm: one.fn, policy, rateRemaining: 1 })))
      .toMatchObject({ status: "ok", unitCount: 1 });
    expect(one.calls.map((c) => titleOf(c.prompt))).toEqual(["11-03"]);

    const manual = scriptedLlm(reply(answer()));
    expect(await r.runRound!(mkCtx(db, "affiliations", { callLlm: manual.fn, policy, rateRemaining: 0, manual: true })))
      .toMatchObject({ status: "ok", unitCount: 2 });
    expect(manual.calls.map((c) => titleOf(c.prompt))).toEqual(["11-02", "11-01"]);

    // 대상이 없으면 호출 없이 빈 회차(mkCtx 기본 callLlm은 불리면 던진다 — 불렸다면 호출 실패로 failed가 됐다)
    expect(await r.runRound!(mkCtx(db, "affiliations"))).toMatchObject({ status: "ok", unitCount: 0 });
  });

  it("저자 행이 서기 전의 인입 스텝(fetch_pdf·extract·metadata)이 대기·실행 중이면 대상이 아니다 — 끝났거나(done·failed) 뒤 스텝(embed)은 상관없다", async () => {
    // extract가 first_page를 쓰고 metadata가 저자를 넣기 전 — 새 논문 먼저라 막 올린 논문이 저자 0명 목록으로 읽힐 뻔한 자리.
    const id = await seedPaper({ title: "막 올림", authors: [] });
    const { r } = runners();
    const ctx = mkCtx(db, "affiliations");
    expect(await r.hasWork(ctx)).toBe(1);
    const [job] = await db.insert(ingestJobs).values({ paperId: id, step: "metadata", status: "pending" }).returning({ id: ingestJobs.id });
    expect(await r.hasWork(ctx)).toBe(0);
    expect(await r.runRound!(mkCtx(db, "affiliations"))).toMatchObject({ status: "ok", unitCount: 0 }); // 선별도 같은 술어 — 호출 없음
    const cases = [
      ["metadata", "running", 0], ["extract", "pending", 0], ["fetch_pdf", "running", 0],
      ["metadata", "done", 1], ["metadata", "failed", 1], ["embed", "pending", 1], ["references", "running", 1],
    ] as const;
    for (const [step, status, n] of cases) {
      await db.update(ingestJobs).set({ step, status }).where(eq(ingestJobs.id, job.id));
      expect(await r.hasWork(ctx), `${step} ${status}`).toBe(n);
    }
    // 다른 논문의 인입 잡은 이 논문을 막지 않는다
    const other = await seedPaper({ title: "다른 논문" });
    await db.insert(ingestJobs).values({ paperId: other, step: "extract", status: "running" });
    expect(await countAffiliationTargets(db)).toBe(1);
  });
});

describe("affiliations 잡 — 답 적용·실패 기록", () => {
  it("좋은 답 → 읽기 원본(source llm · model = 답한 공급자 라벨 · promptVersion) · 저자 행을 위치로 다시 쓴다 · 프롬프트 = 저자 목록(pos:name) + 첫 쪽, 도구 없음", async () => {
    const id = await seedPaper();
    const { r, seeded } = runners();
    const llm = scriptedLlm(reply(answer({ unassigned: [] })));
    const res = await r.runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn }));
    expect(res).toEqual({
      status: "ok", unitCount: 1, provider: "claude", model: "sonnet",
      counters: {
        read: 1, noInfo: 0, mismatch: 0, refetch: 0, stale: 0, failed: 0, gaveUp: 0, callFailed: 0, aliasesPending: 2,
        v1Read: 0, v1Fetched: 0, v1Failed: 0, v1GaveUp: 0, v1Deferred: 0, laterReused: 0, laterObs: 0, nowAtObs: 0,
        llmClaude: 1, llmCodex: 0, llmFallbacks: 0,
      },
      // 종류별 기록(호출 종류 설계 §6) — 한 회차가 한 단위다: 첫 쪽 소속 읽기 종류에 호출 1 · 단위 1
      kinds: { "first-page": { calls: 1, byModel: { "claude:sonnet": 1 }, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 0, ...noUsage() } },
    });
    expect(Object.values(res.counters).every((v) => typeof v === "number")).toBe(true);
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0].allowedTools).toBeUndefined();
    expect(llm.kindsCalled).toEqual(["first-page"]);
    expect(llm.calls[0].prompt.split("\n")).toEqual(expect.arrayContaining(["0:Carlos E. Jimenez", "1:John Yang"]));
    expect(llm.calls[0].prompt).toContain("1Princeton University 2Stanford University");

    expect(await printedOf(id)).toMatchObject({
      v: 1, status: "read", source: "llm", model: "claude:sonnet", readAt: NOW.toISOString(), promptVersion: PRINTED_PROMPT_VERSION,
      hasInfo: true, authorListMatches: true,
      version: null, versionDate: null, // 스탬프 없는 첫 쪽 — "판 없음"이라고 적는다(기관 스펙 §16)
    });
    // 옛 S2 프로필 값(University of Washington)은 첫 쪽 값으로 바뀐다.
    expect(await rowsOf(id)).toEqual([
      { position: 0, affiliation: "Princeton University", affiliations: ["Princeton University"] },
      { position: 1, affiliation: "Stanford University", affiliations: ["Stanford University"] },
    ]);
    expect(seeded()).toBe(1);
    expect(await fetchedAtOf(id)).toEqual(FETCHED); // 저자 목록이 같으면 S2 재수확을 부르지 않는다
    expect(await r.hasWork(mkCtx(db, "affiliations"))).toBe(0);
  });

  it("첫 쪽에 소속이 없는 답도 읽기다(noInfo) — 저자 행은 비고 다시 묻지 않는다", async () => {
    const id = await seedPaper();
    const { r } = runners();
    const llm = scriptedLlm(reply(answer({ hasInfo: false, institutions: [] })));
    expect(await r.runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn })))
      .toMatchObject({ status: "ok", unitCount: 1, counters: { read: 1, noInfo: 1 } });
    expect((await rowsOf(id)).map((x) => [x.affiliation, x.affiliations])).toEqual([[null, []], [null, []]]);
    expect(await r.hasWork(mkCtx(db, "affiliations"))).toBe(0);
  });

  it(`못 읽은 답 → 실패 기록(attempts+1) · 저자 행 무접촉 · 회차는 ok · ${PRINTED_MAX_ATTEMPTS}회면 더 고르지 않는다(gaveUp) · 씨앗 적용 없음`, async () => {
    const id = await seedPaper();
    const { r, seeded } = runners();
    for (let i = 1; i <= PRINTED_MAX_ATTEMPTS; i++) {
      const llm = scriptedLlm(reply("I could not find the affiliations."));
      const res = await r.runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn }));
      expect(res).toMatchObject({
        status: "ok", unitCount: 1,
        counters: { read: 0, failed: 1, gaveUp: i === PRINTED_MAX_ATTEMPTS ? 1 : 0, callFailed: 0, llmClaude: 1 },
      });
      expect(res.lastError).toContain("JSON 객체 없음");
      expect(res.error).toBeUndefined();
      // 못 읽은 답은 회차를 실패로 만들지 않는다(회차 ok → unitsFailed 0) — 종류별 기록에는 못 읽은 답 하나(논문의 최종 답)로 선다. 값은 counters.failed(읽기 실패)와 같은 논문 수다
      expect(res.kinds).toEqual({ "first-page": { calls: 1, byModel: { "claude:sonnet": 1 }, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 1, ...noUsage() } });
      expect(await printedOf(id)).toMatchObject({ status: "failed", attempts: i, error: "JSON 객체 없음" });
    }
    expect((await rowsOf(id)).map((x) => x.affiliation)).toEqual(["University of Washington", "University of Washington"]);
    expect(await r.hasWork(mkCtx(db, "affiliations"))).toBe(0);
    // 상한에 닿은 논문은 고르지 않는다 — 기본 callLlm(불리면 던진다)으로 돌려도 빈 회차다.
    expect(await r.runRound!(mkCtx(db, "affiliations"))).toMatchObject({ status: "ok", unitCount: 0 });
    expect(seeded()).toBe(0);
  });

  it("씨앗 적용은 읽기를 적용할 때마다 — 다음 호출 전에 이미 끝난다(재시작이 호출 한가운데를 끊어도 앞 읽기의 링크는 선다) · 못 읽은 답·빈 회차는 부르지 않는다", async () => {
    await seedPaper({ title: "새", createdAt: new Date("2026-11-03T00:00:00Z") });
    await seedPaper({ title: "중간", createdAt: new Date("2026-11-02T00:00:00Z") });
    await seedPaper({ title: "옛", createdAt: new Date("2026-11-01T00:00:00Z") });
    const { r, seeded } = runners();
    /** 호출마다 그때까지의 씨앗 적용 수를 적는다. */
    const seenAtCall: number[] = [];
    const step = (text: string) => () => { seenAtCall.push(seeded()); return reply(text); };
    const llm = scriptedLlm(step(answer()), step("not json"), step(answer()));
    const ctx = mkCtx(db, "affiliations", { callLlm: llm.fn });
    const res = await r.runRound!(ctx);
    expect(res).toMatchObject({ status: "ok", unitCount: 3, counters: { read: 2, failed: 1, aliasesPending: 4 } }); // 승격 대기 = 씨앗 적용들의 합
    expect(seenAtCall).toEqual([0, 1, 1]); // 첫 읽기의 씨앗 적용이 둘째 호출 전에 끝났다 · 못 읽은 답 뒤엔 없다
    expect(seeded()).toBe(2);
    // 합계는 회차 끝 한 줄 — 성공한 씨앗 적용은 따로 적지 않는다.
    expect(ctx.logs.filter((l) => l.startsWith("씨앗 적용"))).toEqual(["씨앗 적용 2회 — 새 표기 규칙 2·승격 대기 4 · 링크 3"]);

    const bad = scriptedLlm(reply("not json"));
    expect(await r.runRound!(mkCtx(db, "affiliations", { callLlm: bad.fn }))).toMatchObject({ counters: { read: 0, failed: 1, aliasesPending: 0 } });
    expect(seeded()).toBe(2);
  });

  it("씨앗 적용 실패는 기억했다가 같은 회차의 다음 씨앗 적용이 성공하면 지운다(ok) · 마지막 씨앗 적용이 실패면 partial — 읽기는 남는다", async () => {
    await seedPaper({ title: "새", createdAt: new Date("2026-11-02T00:00:00Z") });
    await seedPaper({ title: "옛", createdAt: new Date("2026-11-01T00:00:00Z") });
    const healed = runners({ seedFails: (n) => n === 1 });
    const ctx = mkCtx(db, "affiliations", { callLlm: scriptedLlm(reply(answer())).fn });
    const res = await healed.r.runRound!(ctx);
    expect(res).toMatchObject({ status: "ok", unitCount: 2, counters: { read: 2, aliasesPending: 2 } });
    expect(res.error).toBeUndefined();
    expect(ctx.logs).toContain("씨앗 적용 실패(새 읽은 뒤): 씨앗 고장 — 읽기는 남는다(다음 씨앗 적용이 링크를 잇는다)");
    expect(healed.seeded()).toBe(2);

    await seedPaper({ title: "더 새", createdAt: new Date("2026-11-04T00:00:00Z") });
    await seedPaper({ title: "덜 새", createdAt: new Date("2026-11-03T00:00:00Z") });
    const broken = runners({ seedFails: (n) => n === 2 });
    const last = await broken.r.runRound!(mkCtx(db, "affiliations", { callLlm: scriptedLlm(reply(answer())).fn }));
    expect(last).toMatchObject({ status: "partial", unitCount: 2, counters: { read: 2, aliasesPending: 2 } });
    expect(last.error).toBe("씨앗 적용 실패: 씨앗 고장");
    expect(await countAffiliationTargets(db)).toBe(0); // 읽기는 넷 다 남았다
  });

  it("저자 목록 다름 → 읽기는 적용하고 s2_id가 있으면 s2_fetched_at을 비운다(mismatch·refetch) — s2_id 없는 논문은 비울 것이 없다", async () => {
    const withS2 = await seedPaper({ title: "GAN", s2Id: "S2-GAN", createdAt: new Date("2026-11-02T00:00:00Z") });
    const noS2 = await seedPaper({ title: "pdf only", createdAt: new Date("2026-11-01T00:00:00Z") });
    const { r } = runners();
    // 첫 쪽 저자가 DB 목록에 없다 — 답이 위치를 붙여도 믿지 않는다: 저자 행은 비고(옛 S2 값도 안 남는다) 기관은 바이라인으로만 남는다.
    const llm = scriptedLlm(reply(answer({ authorListMatches: false, institutions: [inst("Université de Montréal", [0, 1])] })));
    const ctx = mkCtx(db, "affiliations", { callLlm: llm.fn });
    const res = await r.runRound!(ctx);
    expect(res).toMatchObject({ status: "ok", unitCount: 2, counters: { read: 2, mismatch: 2, refetch: 1 } });
    expect(await fetchedAtOf(withS2)).toBeNull();
    expect(await fetchedAtOf(noS2)).toEqual(FETCHED);
    expect(await printedOf(withS2)).toMatchObject({ status: "read", authorListMatches: false });
    for (const id of [withS2, noS2]) expect((await rowsOf(id)).map((x) => [x.affiliation, x.affiliations])).toEqual([[null, []], [null, []]]);
    expect(ctx.logs.some((l) => l.startsWith("읽음 GAN") && l.endsWith("저자 목록 다름 → 다음 S2 회차가 저자를 다시 받는다"))).toBe(true);
    expect(ctx.logs.some((l) => l.startsWith("읽음 pdf only") && l.endsWith("저자 목록 다름"))).toBe(true);
  });

  it("씨앗 적용이 던지면 partial — 읽기는 남는다", async () => {
    const id = await seedPaper();
    const { r, seeded } = runners({ seedFails: () => true });
    const llm = scriptedLlm(reply(answer()));
    const res = await r.runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn }));
    expect(res).toMatchObject({ status: "partial", unitCount: 1, counters: { read: 1, aliasesPending: 0 } });
    expect(res.error).toContain("씨앗 적용 실패: 씨앗 고장");
    expect(seeded()).toBe(1);
    expect(await printedOf(id)).toMatchObject({ status: "read" });
  });
});

describe("affiliations 잡 — 호출 사이의 경합(stale)", () => {
  it("호출 사이 S2 재수확이 저자 목록을 갈아 끼우면 답을 쓰지 않는다 — 읽기 원본 null 그대로 · 시도·억제·재수확 요청 없음 · 다음 회차가 새 목록으로 읽는다", async () => {
    const id = await seedPaper({ title: "GAN", s2Id: "S2-GAN" });
    const [newcomer] = await db.insert(authors).values({ name: "Ian Goodfellow", slug: "ian-goodfellow" }).returning({ id: authors.id });
    const { r, seeded } = runners();
    // 호출(30~120초) 한가운데 — 위치 0이 다른 사람이 된다(replacePaperAuthors는 논문 행을 잠그고 바꾼다).
    const llm = scriptedLlm(async () => {
      const old = await authorIdsOf(id);
      await replacePaperAuthors(db, id, [newcomer.id, ...old].map((authorId) => ({ authorId, s2AuthorId: null, s2Affiliations: [], listedName: "x" })));
      return reply(answer({ authorListMatches: false })); // 옛 목록으로 본 답 — 불일치라 했어도 재수확을 부르지 않는다
    });
    const ctx = mkCtx(db, "affiliations", { callLlm: llm.fn });
    const res = await r.runRound!(ctx);
    expect(res).toMatchObject({
      status: "ok", unitCount: 1, counters: { read: 0, stale: 1, mismatch: 0, refetch: 0, failed: 0, callFailed: 0, aliasesPending: 0 },
    });
    expect(res.error).toBeUndefined();
    expect(res.lastError).toBeUndefined();
    expect(ctx.logs.filter((l) => l.startsWith("건너뜀"))).toEqual([
      "건너뜀 GAN: 저자 목록 바뀜 — 쓰지 않는다(아직 대상이면 다음 회차가 지금 목록으로 다시 읽는다)",
    ]);
    expect(await printedOf(id)).toBeNull();
    expect(await fetchedAtOf(id)).toEqual(FETCHED);
    expect((await rowsOf(id)).map((x) => x.affiliation)).toEqual([null, "University of Washington", "University of Washington"]); // 옮긴 값 그대로
    expect(seeded()).toBe(0);
    expect(await db.select().from(jobUnitFailures)).toEqual([]);
    expect(await countAffiliationTargets(db)).toBe(1);

    const next = scriptedLlm(reply(answer({ institutions: [inst("Université de Montréal", [0, 1, 2])] })));
    expect(await r.runRound!(mkCtx(db, "affiliations", { callLlm: next.fn })))
      .toMatchObject({ status: "ok", unitCount: 1, counters: { read: 1, stale: 0 } });
    expect(next.calls[0].prompt.split("\n")).toEqual(expect.arrayContaining(["0:Ian Goodfellow", "1:Carlos E. Jimenez", "2:John Yang"]));
    expect((await rowsOf(id)).map((x) => x.affiliation)).toEqual(["Université de Montréal", "Université de Montréal", "Université de Montréal"]);
  });

  it("목록 밖 저자만 바뀌어도(앞 목록은 같고 전체 수가 다르다) stale", async () => {
    const names = Array.from({ length: PRINTED_AUTHOR_LIST_MAX + 1 }, (_, i) => `Author ${i}`); // 프롬프트에는 앞 PRINTED_AUTHOR_LIST_MAX명만 실린다
    const id = await seedPaper({ title: "Big", authors: names });
    const [extra] = await db.insert(authors).values({ name: "Late Author", slug: "late-author" }).returning({ id: authors.id });
    const { r } = runners();
    const llm = scriptedLlm(async () => {
      await db.insert(paperAuthors).values({ paperId: id, authorId: extra.id, position: PRINTED_AUTHOR_LIST_MAX + 1 });
      return reply(answer());
    });
    expect(await r.runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn })))
      .toMatchObject({ status: "ok", counters: { read: 0, stale: 1 } });
    expect(await printedOf(id)).toBeNull();
  });

  it("못 읽은 답이어도 그사이 읽기가 섰으면(다른 회차·백필) 실패로 덮지 않는다 — stale, 시도로 안 센다", async () => {
    const id = await seedPaper();
    const { r } = runners();
    const llm = scriptedLlm(async () => {
      await db.update(papers).set({ printedAffiliations: READ }).where(eq(papers.id, id));
      return reply("not json");
    });
    const ctx = mkCtx(db, "affiliations", { callLlm: llm.fn });
    const res = await r.runRound!(ctx);
    expect(res).toMatchObject({ status: "ok", unitCount: 1, counters: { read: 0, stale: 1, failed: 0, gaveUp: 0 } });
    expect(res.lastError).toBeUndefined();
    expect(ctx.logs).toContain("건너뜀 SWE-bench: 못 읽은 답(JSON 객체 없음)이지만 그사이 읽혀 실패로 남기지 않는다");
    expect(await printedOf(id)).toEqual(READ);
  });
});

describe("affiliations 잡 — 한도·호출 실패", () => {
  it("한도 → 그 자리에서 멈추고 blocked(한도 난 공급자·재설정 시각) · 앞서 적용한 읽기는 남고 씨앗 적용도 한다 · 막힌 논문은 시도·억제가 없다", async () => {
    const first = await seedPaper({ title: "새", createdAt: new Date("2026-11-02T00:00:00Z") });
    const second = await seedPaper({ title: "옛", createdAt: new Date("2026-11-01T00:00:00Z") });
    const { r, seeded } = runners();
    const resetAt = new Date("2026-11-15T15:00:00Z");
    const llm = scriptedLlm(reply(answer()), () => { throw new LimitError("codex", resetAt, "rate limit"); });
    const res = await r.runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn }));
    expect(res).toMatchObject({ status: "blocked", unitCount: 1, provider: "codex", resetAt, counters: { read: 1, callFailed: 0 } });
    // 한도로 막힌 회차는 실패가 아니다 — 앞서 답이 온 호출 하나만 센다(막힌 호출은 답이 없었다)
    expect(res.kinds).toEqual({ "first-page": { calls: 1, byModel: { "claude:sonnet": 1 }, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 0, ...noUsage() } });
    expect(res.error).toContain("한도(codex");
    expect(seeded()).toBe(1);
    expect(await printedOf(first)).toMatchObject({ status: "read" });
    expect(await printedOf(second)).toBeNull();
    expect(await db.select().from(jobUnitFailures)).toEqual([]);
    expect(await r.hasWork(mkCtx(db, "affiliations"))).toBe(1);
  });

  it("이미 정지 중이라 부르지 않은 막힘(ProviderPausedError)도 그 자리에서 멈추고 blocked — 한도가 아니라 blocker paused · 공급자·재설정 시각 칸 없음 · 시도·억제 없음", async () => {
    const id = await seedPaper();
    const { r } = runners();
    const llm = scriptedLlm(() => { throw new ProviderPausedError("codex", new Date("2026-11-15T15:00:00Z"), "첫 쪽 소속 읽기 — 쓸 공급자가 정지 중이다(codex ~… · 폴백 없음)"); });
    const res = await r.runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn }));
    expect(res).toMatchObject({ status: "blocked", blocker: "paused", error: expect.stringContaining("쓸 공급자가 정지 중이다") });
    expect(res.kinds).toEqual({ "first-page": { calls: 0, byModel: {}, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 0, ...noUsage() } }); // 안 부른 막힘 — 물은 종류는 센다
    expect(res).not.toHaveProperty("provider");
    expect(res).not.toHaveProperty("resetAt");
    expect(await printedOf(id)).toBeNull();
    expect(await db.select().from(jobUnitFailures)).toEqual([]);
    expect(await r.hasWork(mkCtx(db, "affiliations"))).toBe(1);
  });

  it("호출 실패 → 시도로 세지 않는다(읽기 원본 null 그대로) · 그 논문은 잠시 건너뛴다(hasWork 0) · 답이 하나도 없으면 failed · 수동은 다시 시도한다", async () => {
    const id = await seedPaper();
    const { r } = runners();
    const bad = scriptedLlm(() => { throw new Error("CLI 고장"); });
    const res = await r.runRound!(mkCtx(db, "affiliations", { callLlm: bad.fn }));
    expect(res).toMatchObject({ status: "failed", unitCount: 1, counters: { read: 0, failed: 0, callFailed: 1 } });
    expect(res.kinds).toEqual({ "first-page": { calls: 0, byModel: {}, escalated: 0, fallbacks: 0, units: 1, unitsFailed: 1, unreadable: 0, ...noUsage() } }); // 답이 하나도 없던 회차 — 단위 실패 1 · 호출 0
    expect(res.error).toContain("CLI 고장");
    expect(await printedOf(id)).toBeNull();
    expect(await db.select({ unitId: jobUnitFailures.unitId, failures: jobUnitFailures.failures }).from(jobUnitFailures))
      .toEqual([{ unitId: id, failures: 1 }]);
    expect(await r.hasWork(mkCtx(db, "affiliations"))).toBe(0);
    expect(await r.runRound!(mkCtx(db, "affiliations"))).toMatchObject({ status: "ok", unitCount: 0 }); // 억제 중 — 호출 없음

    const good = scriptedLlm(reply(answer()));
    expect(await r.runRound!(mkCtx(db, "affiliations", { callLlm: good.fn, manual: true })))
      .toMatchObject({ status: "ok", unitCount: 1, counters: { read: 1 } });
    expect(await db.select().from(jobUnitFailures)).toEqual([]); // 답이 왔다 — 연속 실패가 끊긴다
  });

  it(`호출 실패가 연속 ${CALL_FAIL_STOP}회면 남은 논문은 다음 회차 · 이어지지 않은 한 번은 건너뛰고 이어 가 partial`, async () => {
    const days = [5, 4, 3, 2, 1];
    for (const d of days) await seedPaper({ title: `11-0${d}`, createdAt: new Date(`2026-11-0${d}T00:00:00Z`) });
    const { r, seeded } = runners();
    const fail = () => { throw new Error("시간 초과"); };

    // 11-05 성공 · 11-04 실패 · 11-03 성공 · 11-02 실패 · 11-01 실패 → 연속 두 번째에서 멈춘다(남은 논문 없음이지만 멈춤 사유는 남는다)
    const llm = scriptedLlm(reply(answer()), fail, reply(answer()), fail, fail);
    const res = await r.runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn }));
    expect(llm.calls).toHaveLength(5);
    expect(res).toMatchObject({ status: "partial", unitCount: 5, counters: { read: 2, callFailed: 3 } });
    expect(res.error).toContain(`호출 실패 연속 ${CALL_FAIL_STOP}회`);
    expect(res.lastError).toContain("시간 초과");
    expect(seeded()).toBe(2); // 읽기마다 한 번

    // 남은 셋(실패한 논문)은 억제 중 — 수동 회차가 다시 묻는다. 처음 두 번이 연달아 죽으면 셋째는 묻지 않는다.
    const again = scriptedLlm(fail, fail, reply(answer()));
    const stopped = await r.runRound!(mkCtx(db, "affiliations", { callLlm: again.fn, manual: true }));
    expect(again.calls).toHaveLength(CALL_FAIL_STOP);
    expect(stopped).toMatchObject({ status: "failed", unitCount: CALL_FAIL_STOP, counters: { read: 0, callFailed: CALL_FAIL_STOP } });
    expect(stopped.error).toContain("남은 논문은 다음 회차");
    expect(seeded()).toBe(2);
  });
});

describe("affiliations 잡 — 실전 씨앗 적용(applySeedAliases)", () => {
  it("읽기를 적용하면 그 자리에서 새 인쇄 표기가 원장에 들어오고(씨앗표 일치 = rule · 그 밖 = pending, 바이라인은 paper_byline 층) 링크가 다시 선다", async () => {
    const id = await seedPaper();
    const r = createAffiliationsRunners(); // 실전 deps
    const llm = scriptedLlm(reply(answer({
      institutions: [inst("Stanford University", [0, 1]), inst("Zeta Robotics Lab", [1]), inst("Qwen Team", [], "team")],
    })));
    const res = await r.runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn }));
    expect(res).toMatchObject({ status: "ok", unitCount: 1, counters: { read: 1, aliasesPending: 2 } });

    const aliases = await db.select({ raw: institutionAliases.raw, source: institutionAliases.source, layer: institutionAliases.layer })
      .from(institutionAliases).orderBy(asc(institutionAliases.raw));
    expect(aliases).toEqual([
      { raw: "Qwen Team", source: "pending", layer: "paper_byline" },
      { raw: "Stanford University", source: "rule", layer: "author_affiliation" },
      { raw: "Zeta Robotics Lab", source: "pending", layer: "author_affiliation" },
    ]);
    const links = await db.select({ slug: institutions.slug, via: paperInstitutions.via, authorCount: paperInstitutions.authorCount })
      .from(paperInstitutions).innerJoin(institutions, eq(institutions.id, paperInstitutions.institutionId))
      .where(eq(paperInstitutions.paperId, id));
    expect(links).toEqual([{ slug: "stanford-university", via: "author_affiliation", authorCount: 2 }]);
  });
});

// 어려우면 큰 모델로 다시(2026-11-26 — reports/llm-policy 시험: 빠른 모델이 첫 쪽의 연구소 표기 "AI Frontiers"를 "소속 없음"으로 읽은 자리).
describe("affiliations 잡 — 어려우면 큰 모델로 다시", () => {
  const ESC = escalating("first-page");
  const fast = (text: string) => reply(text, { provider: "codex", model: "gpt-6.2-sol" });
  const strong = (text: string) => reply(text, { provider: "codex", model: "gpt-6.2-astra" });
  const NO_INFO = answer({ hasInfo: false, institutions: [] });

  it("빠른 모델이 '첫 쪽에 소속 없음' → 같은 프롬프트를 큰 모델로 · 큰 모델이 읽은 소속을 적용하고 그 모델로 적는다 · llmEscalated 1", async () => {
    const id = await seedPaper();
    const { r } = runners();
    const llm = scriptedLlm(fast(NO_INFO), strong(answer()));
    const ctx = mkCtx(db, "affiliations", { callLlm: llm.fn, callPolicies: ESC });
    const res = await r.runRound!(ctx);
    expect(llm.calls.map((c) => c.strong ?? false)).toEqual([false, true]);
    expect(llm.calls[1].prompt).toBe(llm.calls[0].prompt);
    expect(res).toMatchObject({ status: "ok", unitCount: 1, model: "gpt-6.2-astra", counters: { read: 1, noInfo: 0, llmCodex: 2, llmEscalated: 1 } });
    expect(res.kinds).toEqual({ "first-page": { calls: 2, byModel: { "codex:gpt-6.2-sol": 1, "codex:gpt-6.2-astra": 1 }, escalated: 1, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 0, ...noUsage() } });
    expect(await printedOf(id)).toMatchObject({ status: "read", model: "codex:gpt-6.2-astra", hasInfo: true });
    expect((await rowsOf(id)).map((x) => x.affiliation)).toEqual(["Princeton University", "Stanford University"]);
    expect(ctx.logs.some((l) => l.startsWith("큰 모델로 다시") && l.includes("첫 쪽에 소속 없음"))).toBe(true);
  });

  it("못 읽은 답 → 큰 모델로 · 읽히면 실패로 남기지 않는다", async () => {
    const id = await seedPaper();
    const { r } = runners();
    const res = await r.runRound!(mkCtx(db, "affiliations", { callLlm: scriptedLlm(fast("I could not find the affiliations."), strong(answer())).fn, callPolicies: ESC }));
    expect(res).toMatchObject({ status: "ok", counters: { read: 1, failed: 0, llmEscalated: 1 } });
    expect(res.kinds).toEqual({ "first-page": { calls: 2, byModel: { "codex:gpt-6.2-sol": 1, "codex:gpt-6.2-astra": 1 }, escalated: 1, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 0, ...noUsage() } }); // 큰 모델의 답이 읽혔다
    expect(await printedOf(id)).toMatchObject({ status: "read", model: "codex:gpt-6.2-astra" });
  });

  it("큰 모델도 못 읽으면 실패 기록은 한 번(attempts 1)", async () => {
    const id = await seedPaper();
    const { r } = runners();
    const llm = scriptedLlm(fast("nope"), strong("still nope"));
    const res = await r.runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn, callPolicies: ESC }));
    expect(llm.calls).toHaveLength(2);
    expect(res).toMatchObject({ status: "ok", counters: { read: 0, failed: 1, llmEscalated: 1 } });
    // 큰 모델로 다시 물은 뒤에도 못 읽었다 — 질문 하나의 최종 답이라 못 읽은 답은 한 번이다(호출 둘 · 큰 모델로 다시 하나)
    expect(res.kinds).toEqual({ "first-page": { calls: 2, byModel: { "codex:gpt-6.2-sol": 1, "codex:gpt-6.2-astra": 1 }, escalated: 1, fallbacks: 0, units: 1, unitsFailed: 0, unreadable: 1, ...noUsage() } });
    expect(await printedOf(id)).toMatchObject({ status: "failed", attempts: 1 });
  });

  it("큰 모델이 못 읽으면 빠른 모델의 '소속 없음' 답을 적용한다 — 빠른 모델로 적는다", async () => {
    const id = await seedPaper();
    const { r } = runners();
    const res = await r.runRound!(mkCtx(db, "affiliations", { callLlm: scriptedLlm(fast(NO_INFO), strong("garbled")).fn, callPolicies: ESC }));
    expect(res).toMatchObject({ status: "ok", counters: { read: 1, noInfo: 1, failed: 0, llmEscalated: 1 } });
    expect(res.kinds!["first-page"]!.unreadable).toBe(0); // 큰 모델의 답을 못 읽어도 앞 답(읽힌 "소속 없음")을 쓴다 — 최종 답이 읽혔다
    expect(await printedOf(id)).toMatchObject({ status: "read", model: "codex:gpt-6.2-sol", hasInfo: false });
  });

  it("큰 모델 호출이 실패하면 호출 실패와 같다 — 시도로 세지 않고(실패 기록 없음) 앞 답도 쓰지 않는다 · 회차는 partial", async () => {
    const id = await seedPaper();
    const { r } = runners();
    const llm = scriptedLlm(fast(NO_INFO), () => { throw new Error("CLI 고장"); });
    const res = await r.runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn, callPolicies: ESC }));
    expect(res).toMatchObject({ status: "partial", counters: { read: 0, failed: 0, callFailed: 1 } });
    expect(await printedOf(id)).toBeNull();
  });

  it("다시 물을 칸이 없으면(잡이 전역 칸으로 돈다) '소속 없음'도 한 번만 묻는다", async () => {
    await seedPaper();
    const { r } = runners();
    const llm = scriptedLlm(reply(NO_INFO));
    const res = await r.runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn }));
    expect(llm.calls).toHaveLength(1);
    expect(res.counters).not.toHaveProperty("llmEscalated");
  });
});
