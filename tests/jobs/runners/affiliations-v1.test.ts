/**
 * affiliations 잡 — v1 규칙(기관 스펙 §16). PGlite + 가짜 LLM(쪽 글로 답을 고른다) + 가짜 v1 받기(실 네트워크 0).
 * 논문 당시 소속은 v1 첫 쪽에서(링크·저자 행), 뒤 판에만 적힌 것과 now_at 각주는 날짜 있는 관찰(entity_relations)로 간다:
 * Adam — v9 첫 쪽은 Kingma "University of Amsterdam, OpenAI"(2017-01-30), v1 첫 쪽은 Amsterdam만 → 링크 Amsterdam·Toronto · 관찰 Kingma OpenAI
 * 2017-01-30(paper_version v9). 서 있는 최신판 읽기는 다시 묻지 않고 쓴다 · v1을 못 받으면 v1 실패를 세다가 상한이면 최신판을 논문 당시로 둔다.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { asc, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../helpers/db";
import {
  authors, institutionAliases, institutions, jobUnitFailures, paperAuthors, paperInstitutions, papers, type PrintedAffiliations,
} from "@/db/schema";
import { PRINTED_V1_MAX_ATTEMPTS } from "@/institutions/printed";
import { loadAuthorObservations } from "@/institutions/relations";
import { replacePaperAuthors } from "@/ingest/paper-authors";
import { countAffiliationTargets, createAffiliationsRunners, type V1Page } from "@/jobs/runners/affiliations";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import type { CallLlm } from "@/jobs/runners/types";
import { applySeedAliases } from "@/institutions/seed";
import { mkCtx, reply } from "./ctx-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); clearUnitCooldowns(); });

const NOW = new Date("2026-11-16T12:00:00Z");
const PAD = "We introduce Adam, an algorithm for first-order gradient-based optimization of stochastic objective functions. ".repeat(3);
const V9_PAGE = [
  "Published as a conference paper at ICLR 2015", "arXiv:1412.6980v9 [cs.LG] 30 Jan 2017", "ADAM: A METHOD FOR STOCHASTIC OPTIMIZATION",
  "Diederik P. Kingma*", "University of Amsterdam, OpenAI", "dpkingma@openai.com", "Jimmy Lei Ba∗", "University of Toronto", "jimmy@psi.utoronto.ca", PAD,
].join("\n");
const V1_PAGE = [
  "arXiv:1412.6980v1 [cs.LG] 22 Dec 2014", "ADAM: A METHOD FOR STOCHASTIC OPTIMIZATION",
  "Diederik P. Kingma", "University of Amsterdam", "dpkingma@uva.nl", "Jimmy Lei Ba", "University of Toronto", "† Now at Google DeepMind", PAD,
].join("\n");

const inst = (name: string, authorPositions: number[], kind = "affiliation", printed = name) => ({ name, unit: null, printed, kind, authorPositions });
const answer = (institutions: unknown[], over: Record<string, unknown> = {}) =>
  JSON.stringify({ hasInfo: true, authorListMatches: true, unassigned: [], institutions, ...over });
const V9_ANSWER = answer([
  inst("University of Amsterdam", [0], "affiliation", "University of Amsterdam, OpenAI"),
  inst("OpenAI", [0], "affiliation", "University of Amsterdam, OpenAI"),
  inst("University of Toronto", [1]),
]);
const V1_ANSWER = answer([inst("University of Amsterdam", [0]), inst("University of Toronto", [1])]);
const V1_ANSWER_NOW_AT = answer([inst("University of Amsterdam", [0]), inst("University of Toronto", [1]), inst("Google DeepMind", [1], "now_at", "† Now at Google DeepMind")]);

/** 쪽 글로 답을 고르는 가짜 LLM — v9 쪽(openai 메일)·v1 쪽(uva 메일). 부른 프롬프트를 남긴다. text를 함수로 주면 그때 부른다(경합 주입). */
function pageLlm(answers: { v9?: string | (() => string | Promise<string>); v1?: string | (() => string | Promise<string>) }) {
  const calls: string[] = [];
  const fn: CallLlm = async (_kind, prompt) => {
    calls.push(prompt);
    const which = prompt.includes("dpkingma@openai.com") ? answers.v9 : prompt.includes("dpkingma@uva.nl") ? answers.v1 : undefined;
    if (which === undefined) throw new Error("이 쪽을 읽으면 안 된다");
    return reply(typeof which === "function" ? await which() : which);
  };
  const pages = () => calls.map((p) => (p.includes("dpkingma@openai.com") ? "v9" : "v1"));
  return { fn, calls, pages };
}

/** 가짜 v1 받기 — 차례로 답한다(마지막 답 반복). 받은 arXiv id를 남긴다. */
function v1Fetcher(...steps: V1Page[]) {
  const asked: string[] = [];
  const fetchV1 = async (arxivId: string): Promise<V1Page> => {
    asked.push(arxivId);
    return steps[Math.min(asked.length - 1, steps.length - 1)];
  };
  return { fetchV1, asked };
}
const V1_OK: V1Page = { ok: true, page: V1_PAGE };
const NOT_FOUND: V1Page = { ok: false, transient: false, error: "HTTP 404" };
const BUSY: V1Page = { ok: false, transient: true, error: "HTTP 503" };

function runners(fetchV1: (id: string) => Promise<V1Page>, seed: "fake" | "real" = "fake") {
  return createAffiliationsRunners({
    seed: seed === "real" ? applySeedAliases : async () => ({ institutions: 0, aliases: { rule: 0, pending: 0 }, links: 0 }),
    now: () => NOW, fetchV1,
  });
}

let slugN = 0;
async function seedAdam(over: { printed?: PrintedAffiliations | null; firstPageV1?: string | null; arxivId?: string | null; kingma?: Partial<typeof authors.$inferInsert> } = {}) {
  const [p] = await db.insert(papers).values({
    title: "Adam", status: "ready", firstPage: V9_PAGE, arxivId: over.arxivId === undefined ? "1412.6980" : over.arxivId,
    printedAffiliations: over.printed ?? null, firstPageV1: over.firstPageV1 ?? null, publicationDate: "2014-12-22",
  }).returning({ id: papers.id });
  const ids: string[] = [];
  for (const [i, name] of ["Diederik P. Kingma", "Jimmy Ba"].entries()) {
    const [a] = await db.insert(authors).values({ name, slug: `author-${++slugN}`, ...(i === 0 ? over.kingma : {}) }).returning({ id: authors.id });
    await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: i });
    ids.push(a.id);
  }
  return { id: p.id, kingma: ids[0], ba: ids[1] };
}

/** 11-15 시험값처럼 v9 첫 쪽에서 읽은 기록(이행 백필이 판을 적은 뒤). */
const V9_READ: PrintedAffiliations = {
  v: 1, status: "read", source: "dryrun", readAt: "2026-11-15T09:00:00.000Z", model: null, hasInfo: true, authorListMatches: null, unassigned: [],
  institutions: [
    { name: "University of Amsterdam", unit: null, printed: "University of Amsterdam, OpenAI", kind: "affiliation", authorPositions: [0] },
    { name: "OpenAI", unit: null, printed: "University of Amsterdam, OpenAI", kind: "affiliation", authorPositions: [0] },
    { name: "University of Toronto", unit: null, printed: "University of Toronto", kind: "affiliation", authorPositions: [1] },
  ],
  version: "v9", versionDate: "2017-01-30",
};

const printedOf = async (id: string) => (await db.select({ v: papers.printedAffiliations }).from(papers).where(eq(papers.id, id)))[0].v;
const v1PageOf = async (id: string) => (await db.select({ v: papers.firstPageV1 }).from(papers).where(eq(papers.id, id)))[0].v;
const affiliationsOf = async (id: string) =>
  (await db.select({ a: paperAuthors.affiliations }).from(paperAuthors).where(eq(paperAuthors.paperId, id)).orderBy(asc(paperAuthors.position))).map((r) => r.a);
const observations = async (ids: string[]) =>
  (await loadAuthorObservations(db, ids)).map((o) => ({ author: o.authorId, raw: o.raw, from: o.validFrom, source: o.source, version: o.paperVersion }));

describe("v1 규칙 — 논문 당시는 v1 첫 쪽, 뒤 판에만 적힌 것은 날짜 있는 관찰", () => {
  it("Adam(안 읽음 · first_page = v9): v9를 읽고 v1을 받아 읽는다 → 링크·저자 행은 Amsterdam·Toronto뿐 · 관찰 Kingma OpenAI 2017-01-30(paper_version v9)", async () => {
    const { id, kingma, ba } = await seedAdam();
    const llm = pageLlm({ v9: V9_ANSWER, v1: V1_ANSWER });
    const f = v1Fetcher(V1_OK);
    const res = await runners(f.fetchV1, "real").runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn }));

    expect(llm.pages()).toEqual(["v9", "v1"]);
    expect(f.asked).toEqual(["1412.6980"]);
    expect(res).toMatchObject({
      status: "ok", unitCount: 1, // 단위는 논문 — 한 편이 호출 둘(v9·v1)을 썼다
      counters: { llmClaude: 2 },
    });
    expect(res).toMatchObject({
      counters: { read: 1, v1Read: 1, v1Fetched: 1, laterReused: 0, laterObs: 1, nowAtObs: 0, v1Failed: 0, v1Deferred: 0, stale: 0 },
    });
    expect(await v1PageOf(id)).toBe(V1_PAGE);
    expect(await printedOf(id)).toMatchObject({
      status: "read", source: "llm", version: "v1", versionDate: "2014-12-22",
      later: { version: "v9", versionDate: "2017-01-30", source: "llm", readAt: NOW.toISOString(), model: "claude:sonnet" },
      institutions: [{ name: "University of Amsterdam" }, { name: "University of Toronto" }],
    });
    expect(await affiliationsOf(id)).toEqual([["University of Amsterdam"], ["University of Toronto"]]);
    expect(await observations([kingma, ba])).toEqual([{ author: kingma, raw: "OpenAI", from: "2017-01-30", source: "paper_version", version: "v9" }]);
    const [obs] = await loadAuthorObservations(db, [kingma]);
    expect(obs).toMatchObject({ paperId: id, evidence: { printed: "University of Amsterdam, OpenAI", kind: "affiliation", unit: null } });

    // 링크(실전 씨앗 적용): Toronto(씨앗표)만 선다 — OpenAI는 이 논문의 기관이 아니다(2014년 논문 · OpenAI는 2015-12 설립)
    const links = await db.select({ slug: institutions.slug }).from(paperInstitutions)
      .innerJoin(institutions, eq(institutions.id, paperInstitutions.institutionId)).where(eq(paperInstitutions.paperId, id));
    expect(links.map((l) => l.slug)).toEqual(["university-of-toronto"]);
    expect((await db.select({ raw: institutionAliases.raw }).from(institutionAliases)).map((r) => r.raw).sort())
      .toEqual(["University of Amsterdam", "University of Toronto"]);
    // 저자 현 소속(캐시)은 논문 출처 관찰로 바뀌지 않는다
    expect((await db.select({ v: authors.currentAffiliation }).from(authors).where(eq(authors.id, kingma)))[0].v).toBeNull();
    expect(await countAffiliationTargets(db)).toBe(0);
  });

  it("서 있는 v9 읽기(11-15 시험값)는 다시 묻지 않는다 — 받아 둔 v1 쪽만 읽는다(호출 1·받기 0) · v1의 now_at 각주도 관찰(v1 날짜)", async () => {
    const { id, kingma, ba } = await seedAdam({ printed: V9_READ, firstPageV1: V1_PAGE });
    expect(await countAffiliationTargets(db)).toBe(1);
    const llm = pageLlm({ v1: V1_ANSWER_NOW_AT });
    const f = v1Fetcher(V1_OK);
    const res = await runners(f.fetchV1).runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn }));
    expect(llm.pages()).toEqual(["v1"]);
    expect(f.asked).toEqual([]);
    expect(res).toMatchObject({ status: "ok", unitCount: 1, counters: { read: 1, v1Read: 1, v1Fetched: 0, laterReused: 1, laterObs: 1, nowAtObs: 1 } });
    expect(await printedOf(id)).toMatchObject({
      version: "v1", versionDate: "2014-12-22", later: { version: "v9", versionDate: "2017-01-30", source: "dryrun", readAt: V9_READ.status === "read" ? V9_READ.readAt : "" },
    });
    expect(await affiliationsOf(id)).toEqual([["University of Amsterdam"], ["University of Toronto"]]);
    expect(await observations([kingma, ba])).toEqual([
      { author: ba, raw: "Google DeepMind", from: "2014-12-22", source: "now_at", version: "v1" },
      { author: kingma, raw: "OpenAI", from: "2017-01-30", source: "paper_version", version: "v9" },
    ]);
    // 다시 돌려도 대상이 아니다(v1 읽기) — 관찰도 그대로
    expect(await countAffiliationTargets(db)).toBe(0);
  });

  it("정체성이 모호한 저자(identity_verdict ambiguous)의 자리는 관찰을 적지 않는다 — 링크·저자 행은 그대로 v1에서", async () => {
    const { id, kingma } = await seedAdam({ printed: V9_READ, firstPageV1: V1_PAGE, kingma: { identityVerdict: "ambiguous" } });
    const llm = pageLlm({ v1: V1_ANSWER });
    expect(await runners(v1Fetcher(V1_OK).fetchV1).runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn })))
      .toMatchObject({ counters: { read: 1, v1Read: 1, laterObs: 0 } });
    expect(await observations([kingma])).toEqual([]);
    expect(await affiliationsOf(id)).toEqual([["University of Amsterdam"], ["University of Toronto"]]);
  });

  it("호출 사이 저자 목록이 바뀌면(읽기 원본이 비워진다) v1 읽기를 쓰지 않는다 — stale · 받아 둔 v1 쪽은 남는다", async () => {
    const { id, kingma, ba } = await seedAdam({ printed: V9_READ });
    const llm = pageLlm({
      v1: async () => {
        await replacePaperAuthors(db, id, [ba, kingma].map((authorId) => ({ authorId, s2AuthorId: null, s2Affiliations: [], listedName: "x" })));
        return V1_ANSWER;
      },
    });
    const res = await runners(v1Fetcher(V1_OK).fetchV1).runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn }));
    expect(res).toMatchObject({ status: "ok", counters: { read: 0, stale: 1, v1Fetched: 1, laterReused: 0 } });
    expect(await printedOf(id)).toBeNull(); // 저자 목록 교체가 비웠다 — 다음 회차가 ②로 다시 읽는다
    expect(await v1PageOf(id)).toBe(V1_PAGE);
    expect(await observations([kingma, ba])).toEqual([]);
  });
});

describe("v1 실패 — 따로 세고, 상한이면 최신판을 논문 당시로 둔다", () => {
  it(`서 있는 v9 읽기 + v1 없음(404): 호출 없이 v1Attempts를 센다 · ${PRINTED_V1_MAX_ATTEMPTS}회면 note를 남기고 더 받지 않는다 · 저자 행은 v9 그대로`, async () => {
    const { id } = await seedAdam({ printed: V9_READ });
    await db.update(paperAuthors).set({ affiliations: ["University of Amsterdam", "OpenAI"], affiliation: "University of Amsterdam" })
      .where(eq(paperAuthors.position, 0));
    const f = v1Fetcher(NOT_FOUND);
    for (let i = 1; i <= PRINTED_V1_MAX_ATTEMPTS; i++) {
      const ctx = mkCtx(db, "affiliations"); // 호출이 있으면 던진다
      const res = await runners(f.fetchV1).runRound!(ctx);
      const last = i === PRINTED_V1_MAX_ATTEMPTS;
      expect(res).toMatchObject({ status: "ok", unitCount: 0, counters: { read: 0, v1Failed: 1, v1GaveUp: last ? 1 : 0, v1Deferred: 0 } });
      expect(res.lastError).toContain("HTTP 404");
      const rec = await printedOf(id);
      expect(rec).toMatchObject({ status: "read", version: "v9", v1Attempts: i, readAt: "2026-11-15T09:00:00.000Z" });
      expect(rec?.status === "read" && rec.note !== undefined).toBe(last);
    }
    expect(f.asked).toHaveLength(PRINTED_V1_MAX_ATTEMPTS);
    const rec = await printedOf(id);
    expect(rec?.status === "read" ? rec.note : "").toContain("v9 첫 쪽을 논문 당시로 둔다");
    expect(await countAffiliationTargets(db)).toBe(0);
    expect((await affiliationsOf(id))[0]).toEqual(["University of Amsterdam", "OpenAI"]); // 최신판 값이 논문 당시로 남는다(포기 — note)
  });

  it("일시 장애(503 등)는 세지 않는다 — 단위 억제(v1Deferred) · 답이 없던 회차는 failed · 수동 회차는 다시 받는다", async () => {
    const { id } = await seedAdam({ printed: V9_READ });
    const f = v1Fetcher(BUSY, V1_OK);
    const res = await runners(f.fetchV1).runRound!(mkCtx(db, "affiliations"));
    expect(res).toMatchObject({ status: "failed", unitCount: 0, counters: { v1Deferred: 1, v1Failed: 0 } });
    expect(res.error).toContain("HTTP 503");
    expect(await printedOf(id)).toEqual(V9_READ); // 기록 무접촉
    expect(await db.select({ unitId: jobUnitFailures.unitId }).from(jobUnitFailures)).toEqual([{ unitId: id }]);
    expect(await runners(f.fetchV1).hasWork(mkCtx(db, "affiliations"))).toBe(0); // 억제 중

    const llm = pageLlm({ v1: V1_ANSWER });
    expect(await runners(f.fetchV1).runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn, manual: true })))
      .toMatchObject({ status: "ok", counters: { read: 1, v1Read: 1, v1Fetched: 1 } });
    expect(await db.select().from(jobUnitFailures)).toEqual([]); // 답이 왔다 — 억제가 풀린다
  });

  it("안 읽은 v9 논문 + v1 없음: 받은 v9 읽기를 v1Attempts 1과 함께 논문 당시로 적용해 둔다 → 다음 회차부터는 v1만 다시 해 본다(서 있는 읽기 재사용)", async () => {
    const { id, kingma } = await seedAdam();
    const llm = pageLlm({ v9: V9_ANSWER, v1: V1_ANSWER });
    const f = v1Fetcher(NOT_FOUND, V1_OK);
    const first = await runners(f.fetchV1).runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn }));
    expect(first).toMatchObject({ status: "ok", unitCount: 1, counters: { read: 1, v1Read: 0, v1Failed: 1, laterObs: 0 } });
    expect(await printedOf(id)).toMatchObject({ version: "v9", versionDate: "2017-01-30", v1Attempts: 1 });
    expect(await affiliationsOf(id)).toEqual([["University of Amsterdam", "OpenAI"], ["University of Toronto"]]); // 잠시 v9가 논문 당시
    expect(await countAffiliationTargets(db)).toBe(1);

    const second = await runners(f.fetchV1).runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn }));
    expect(second).toMatchObject({ status: "ok", unitCount: 1, counters: { read: 1, v1Read: 1, laterReused: 1, laterObs: 1 } });
    expect(llm.pages()).toEqual(["v9", "v1"]); // v9는 처음 한 번만 물었다
    expect(await affiliationsOf(id)).toEqual([["University of Amsterdam"], ["University of Toronto"]]);
    expect(await observations([kingma])).toEqual([{ author: kingma, raw: "OpenAI", from: "2017-01-30", source: "paper_version", version: "v9" }]);
  });

  it("v1 쪽의 답을 못 읽음 · 받은 쪽이 다른 판 — 둘 다 v1 실패(시도로 셈) · 다른 판 쪽은 받아 두지 않는다", async () => {
    const { id } = await seedAdam({ printed: V9_READ, firstPageV1: V1_PAGE });
    const llm = pageLlm({ v1: "I cannot read this." });
    const res = await runners(v1Fetcher(V1_OK).fetchV1).runRound!(mkCtx(db, "affiliations", { callLlm: llm.fn }));
    expect(res).toMatchObject({ status: "ok", unitCount: 1, counters: { read: 0, v1Failed: 1, failed: 0 } });
    expect(await printedOf(id)).toMatchObject({ version: "v9", v1Attempts: 1 });

    const other = await seedAdam({ printed: V9_READ });
    await db.update(papers).set({ printedAffiliations: { ...V9_READ, v1Attempts: PRINTED_V1_MAX_ATTEMPTS } }).where(eq(papers.id, id)); // 앞 논문은 빼 둔다
    const wrong: V1Page = { ok: true, page: V1_PAGE.replace("1412.6980v1", "1412.6980v2") };
    const r2 = await runners(v1Fetcher(wrong).fetchV1).runRound!(mkCtx(db, "affiliations"));
    expect(r2).toMatchObject({ counters: { v1Failed: 1, v1Fetched: 0 } });
    expect(r2.lastError).toContain("스탬프가 다르다");
    expect(await v1PageOf(other.id)).toBeNull();
    expect(await printedOf(other.id)).toMatchObject({ v1Attempts: 1 });
  });
});

describe("v1 대상 술어(hasWork = 회차 선별)", () => {
  it("판이 적힌 v2 이후 읽기 ∧ arXiv id ∧ v1 실패 상한 전만 — 판을 적기 전의 옛 기록·v1 읽기·스탬프 없는 읽기·arXiv id 없음은 아니다", async () => {
    const legacy = { ...V9_READ } as Record<string, unknown>;
    delete legacy.version;
    delete legacy.versionDate;
    await seedAdam({ printed: legacy as PrintedAffiliations });
    await seedAdam({ printed: { ...V9_READ, version: "v1", versionDate: "2014-12-22" } });
    await seedAdam({ printed: { ...V9_READ, version: null, versionDate: null } });
    await seedAdam({ printed: V9_READ, arxivId: null });
    await seedAdam({ printed: { ...V9_READ, v1Attempts: PRINTED_V1_MAX_ATTEMPTS } });
    expect(await countAffiliationTargets(db)).toBe(0);
    await seedAdam({ printed: { ...V9_READ, v1Attempts: PRINTED_V1_MAX_ATTEMPTS - 1 } });
    await seedAdam({ printed: { ...V9_READ, version: "v10" } });
    expect(await countAffiliationTargets(db)).toBe(2);
  });
});
