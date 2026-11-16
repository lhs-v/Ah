// 날짜 있는 관계 이행 백필(기관 스펙 §16 — relations-backfill.ts) — PGlite. 셈만은 되감고(쓰기 0, 수는 적용과 같다), 적용은 ①판 적기 ②기관 관계
// ③현 소속 관찰 ④now_at 관찰을 한 트랜잭션에서 하고, 다시 돌리면 아무것도 쓰지 않는다.
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import {
  authorIdentityRevisions, authors, entityRelations, institutionAliasRevisions, institutionAliases, institutions, paperAuthors, papers,
  type PrintedAffiliations, type PrintedInstitution,
} from "@/db/schema";
import { loadAuthorObservations, loadInstitutionRelations, observeAuthorAffiliation } from "@/institutions/relations";
import { runRelationsBackfill } from "@/institutions/relations-backfill";
import { cmpStr } from "@/lib/cmp";
import { seedAuthorRow, seedInstitution } from "./fixture";

const PAD = " body text".repeat(30);
const read = (institutions: PrintedInstitution[], over: Partial<Extract<PrintedAffiliations, { status: "read" }>> = {}): PrintedAffiliations => ({
  v: 1, status: "read", source: "dryrun", readAt: "2026-11-15T09:00:00.000Z", model: null,
  hasInfo: true, authorListMatches: null, unassigned: [], institutions, ...over,
});
const pi = (name: string, authorPositions: number[], kind: PrintedInstitution["kind"] = "affiliation"): PrintedInstitution =>
  ({ name, unit: null, printed: name, kind, authorPositions });

async function paper(db: TestDb, title: string, firstPage: string, printed: PrintedAffiliations | null, arxivId: string | null = null) {
  const [p] = await db.insert(papers).values({ title, status: "ready", firstPage, printedAffiliations: printed, arxivId }).returning({ id: papers.id });
  return p.id;
}

async function seedOld(db: TestDb) {
  // ① 읽기 기록(판을 적기 전) — v9 스탬프(arXiv id 있음 → v1 대상) · v1 스탬프 · 스탬프 없음 · v3인데 arXiv id 없음 · 실패 기록 · 이미 판이 적힌 기록
  const adam = await paper(db, "Adam", `arXiv:1412.6980v9 [cs.LG] 30 Jan 2017\nKingma${PAD}`, read([pi("OpenAI", [0])]), "1412.6980");
  const v1 = await paper(db, "V1", `arXiv:2301.00001v1 [cs.CL] 2 Jan 2023${PAD}`,
    read([pi("MIT", [0]), pi("Google DeepMind", [1], "now_at"), pi("Anthropic", [], "now_at")]), "2301.00001");
  await paper(db, "No stamp", `JOURNAL HEADER${PAD}`, read([pi("ETH Zurich", [0])]));
  await paper(db, "No arXiv id", `arXiv:2302.00002v3 [cs.LG] 9 Mar 2023${PAD}`, read([]));
  await paper(db, "Failed", `arXiv:2303.00003v2 [cs.LG] 1 Apr 2023${PAD}`, { v: 1, status: "failed", attempts: 1, at: "2026-11-15T00:00:00.000Z", error: "x" });
  await paper(db, "Annotated", `arXiv:2304.00004v2 [cs.LG] 1 May 2023${PAD}`, read([], { version: "v2", versionDate: "2023-05-01" }), "2304.00004");
  const mismatch = await paper(db, "Mismatch", `arXiv:2305.00005v1 [cs.LG] 1 Jun 2023${PAD}`,
    read([pi("Elsewhere", [0], "now_at")], { authorListMatches: false }), "2305.00005");
  // 저자 — v1 논문의 1번 자리(now_at Google DeepMind), 2번 자리는 정체성이 모호(now_at 없음이지만 아래 다른 논문에서 본다)
  const ada = await seedAuthorRow(db, "ada");
  const bob = await seedAuthorRow(db, "bob");
  const amb = await seedAuthorRow(db, "amb");
  await db.update(authors).set({ identityVerdict: "ambiguous" }).where(eq(authors.id, amb));
  await db.insert(paperAuthors).values([
    { paperId: v1, authorId: ada, position: 0 }, { paperId: v1, authorId: bob, position: 1 },
    { paperId: adam, authorId: ada, position: 0 }, { paperId: mismatch, authorId: bob, position: 0 },
  ]);
  const ambPaper = await paper(db, "Amb", `arXiv:2306.00006v1 [cs.LG] 1 Jul 2023${PAD}`, read([pi("Somewhere", [0], "now_at")]), "2306.00006");
  await db.insert(paperAuthors).values({ paperId: ambPaper, authorId: amb, position: 0 });

  // ② 기관 — 씨앗과 같은 상위(seed) · 씨앗 흡수(seed, 2023-04-20) · 씨앗 slug지만 다른 상위(llm) · 승격이 만든 기관(llm + 묶음 id) ·
  //    사람 재지정이 만든 기관(user) · 상위 없는 기관
  const google = await seedInstitution(db, "google", { name: "Google" });
  const meta = await seedInstitution(db, "meta", { name: "Meta" });
  const gdm = await seedInstitution(db, "google-deepmind", { name: "Google DeepMind", parentId: google });
  await seedInstitution(db, "google-brain", { name: "Google Brain", mergedIntoId: gdm });
  await seedInstitution(db, "meta-ai", { name: "Meta AI (FAIR)", parentId: google }); // 씨앗은 meta — 다른 결정
  const alibaba = await seedInstitution(db, "alibaba", { name: "Alibaba" });
  const qwen = await seedInstitution(db, "qwen-team", { name: "Qwen Team", parentId: alibaba });
  const ar = await seedInstitution(db, "google-ar", { name: "Google AR", parentId: google });
  void meta;
  await db.insert(institutionAliases).values([
    { raw: "Qwen Team", institutionId: qwen, source: "llm", layer: "paper_byline" },
    { raw: "Google AR", institutionId: ar, source: "manual", layer: "author_affiliation" },
  ]);
  await db.insert(institutionAliasRevisions).values([
    { raw: "Qwen Team", action: "promote", afterId: qwen, actor: "llm", reason: "팀 = Alibaba 산하", evidence: { batchId: "b-qwen", decision: { action: "new" } } },
    { raw: "Google AR", action: "reassign", afterId: ar, actor: "user", reason: "사용자 재지정", evidence: { created: { slug: "google-ar", name: "Google AR" } } },
  ]);

  // ③ 현 소속 — 검증기 원장 행이 세움(llm) · 사람 되돌리기가 세움(user) · 원장 행 없음(identity_checked_at) · 이미 관찰 있음
  const llmAuthor = await seedAuthorRow(db, "llm-a", { currentAffiliation: "Uni X" });
  const userAuthor = await seedAuthorRow(db, "user-a", { currentAffiliation: "Uni Y" });
  const bare = await seedAuthorRow(db, "bare-a", { currentAffiliation: "Uni Z" });
  await db.update(authors).set({ identityCheckedAt: new Date("2026-09-03T05:00:00Z") }).where(eq(authors.id, bare));
  const done = await seedAuthorRow(db, "done-a");
  await observeAuthorAffiliation(db, { authorId: done, raw: "Uni W", validFrom: "2026-11-01", source: "author_verify" });
  const snap = (currentAffiliation: string | null) => ({ s2AuthorId: null, s2IdAliases: [], name: "n", aliases: [], currentAffiliation, links: null });
  const [llmRev] = await db.insert(authorIdentityRevisions).values({
    authorId: llmAuthor, action: "verify", verdict: "confirmed", before: snap(null), after: snap("Uni X"), reason: "겹침 3/3", actor: "llm",
    createdAt: new Date("2026-09-20T10:00:00Z"),
  }).returning({ id: authorIdentityRevisions.id });
  await db.insert(authorIdentityRevisions).values([
    { authorId: userAuthor, action: "verify", verdict: "confirmed", before: snap(null), after: snap("Uni Q"), actor: "llm", createdAt: new Date("2026-09-01T00:00:00Z") },
    { authorId: userAuthor, action: "revert", before: snap("Uni Q"), after: snap("Uni Y"), actor: "user", reason: "사용자 되돌리기", createdAt: new Date("2026-10-02T00:00:00Z") },
  ]);
  return { adam, v1, ada, bob, amb, google, gdm, alibaba, qwen, ar, llmAuthor, userAuthor, bare, done, llmRevId: llmRev.id };
}

async function snapshot(db: TestDb) {
  return {
    printed: await db.select({ id: papers.id, v: papers.printedAffiliations }).from(papers).orderBy(papers.id),
    relations: await db.select().from(entityRelations).orderBy(entityRelations.id),
    institutions: await db.select().from(institutions).orderBy(institutions.slug),
    authors: await db.select({ id: authors.id, c: authors.currentAffiliation }).from(authors).orderBy(authors.id),
  };
}

// 읽기 기록 7(실패 기록은 읽기가 아니다) — 판을 적은 6: v1 셋(V1·Mismatch·Amb)·v3(arXiv id 없음 — v1 대상 아님)·v9(Adam — v1 대상)·스탬프 없음 하나.
const EXPECTED = {
  readings: { annotated: 6, byVersion: { none: 1, v1: 3, v3: 1, v9: 1 }, alreadyAnnotated: 1, v1Targets: 1 },
  institutionRelations: { seed: 2, llm: 2, user: 1, skipped: 0 },
  authorObservations: { author_verify: 2, user: 1, skipped: 1 },
  nowAt: { observations: 1, papers: 1 },
};

describe("runRelationsBackfill — PGlite(이행 ①~④)", () => {
  it("셈만은 같은 트랜잭션을 되감아 쓰지 않고, 수는 적용과 같다", async () => {
    const db = await createTestDb();
    await seedOld(db);
    const before = await snapshot(db);
    const dry = await runRelationsBackfill(db, { apply: false });
    expect(await snapshot(db)).toEqual(before);
    expect(await db.select().from(entityRelations)).toHaveLength(1); // 시드의 "이미 관찰 있음" 한 행뿐
    expect(dry).toEqual(EXPECTED);
    expect(await runRelationsBackfill(db, { apply: true })).toEqual(dry);
  });

  it("적용: 판 적기 · 관계(seed 날짜·llm 묶음 id·user) · 현 소속 관찰(세운 원장 행의 날짜·출처) · now_at 관찰 — 다시 돌리면 아무것도 쓰지 않는다", async () => {
    const db = await createTestDb();
    const s = await seedOld(db);
    const r = await runRelationsBackfill(db, { apply: true });
    expect(r).toEqual(EXPECTED);

    // ① 판 — Adam은 v9(2017-01-30): 잡의 v1 대상
    const printedOf = async (id: string) => (await db.select({ v: papers.printedAffiliations }).from(papers).where(eq(papers.id, id)))[0].v;
    expect(await printedOf(s.adam)).toMatchObject({ version: "v9", versionDate: "2017-01-30", institutions: [{ name: "OpenAI" }] });
    expect(await printedOf(s.v1)).toMatchObject({ version: "v1", versionDate: "2023-01-02" });

    // ② 관계 — 캐시는 그대로(같은 값으로 다시 섰다)
    const rels = await loadInstitutionRelations(db);
    const slugs = new Map((await db.select({ id: institutions.id, slug: institutions.slug }).from(institutions)).map((x) => [x.id, x.slug]));
    expect(rels.map((x) => [slugs.get(x.subjectId), x.kind, slugs.get(x.objectId), x.source, x.validFrom]).sort((a, b) => cmpStr(String(a[0]), String(b[0])))).toEqual([
      ["google-ar", "part_of", "google", "user", null],
      ["google-brain", "merged_into", "google-deepmind", "seed", "2023-04-20"],
      ["google-deepmind", "part_of", "google", "seed", null],
      ["meta-ai", "part_of", "google", "llm", null], // 씨앗 slug지만 씨앗과 다른 상위 — 씨앗이 정한 관계가 아니다
      ["qwen-team", "part_of", "alibaba", "llm", null],
    ]);
    expect(rels.find((x) => x.subjectId === s.qwen)!.evidence).toMatchObject({ batchId: "b-qwen", reason: "팀 = Alibaba 산하", backfill: true });
    expect((await db.select({ p: institutions.parentId }).from(institutions).where(eq(institutions.id, s.qwen)))[0].p).toBe(s.alibaba);

    // ③ 현 소속 관찰
    const obs = await loadAuthorObservations(db, [s.llmAuthor, s.userAuthor, s.bare, s.done]);
    expect(obs.map((o) => [o.authorId, o.raw, o.source, o.validFrom])).toEqual([
      [s.bare, "Uni Z", "author_verify", "2026-09-03"],
      [s.llmAuthor, "Uni X", "author_verify", "2026-09-20"],
      [s.userAuthor, "Uni Y", "user", "2026-10-02"],
      [s.done, "Uni W", "author_verify", "2026-11-01"],
    ]);
    expect(obs[1].evidence).toMatchObject({ revisionId: s.llmRevId, reason: "겹침 3/3", backfill: true });
    expect((await db.select({ c: authors.currentAffiliation }).from(authors).where(eq(authors.id, s.userAuthor)))[0].c).toBe("Uni Y");

    // ④ now_at — 저자 위치 있는 것만 · 저자 목록 다름·모호한 저자는 건너뛴다 · 그 쪽 판의 날짜
    const nowAt = (await loadAuthorObservations(db, [s.ada, s.bob, s.amb])).filter((o) => o.source === "now_at");
    expect(nowAt.map((o) => [o.authorId, o.raw, o.validFrom, o.paperVersion, o.paperId])).toEqual([[s.bob, "Google DeepMind", "2023-01-02", "v1", s.v1]]);

    // 다시 돌리면 아무것도 쓰지 않는다
    const before = await snapshot(db);
    expect(await runRelationsBackfill(db, { apply: true })).toEqual({
      readings: { annotated: 0, byVersion: {}, alreadyAnnotated: 7, v1Targets: 0 },
      institutionRelations: { seed: 0, llm: 0, user: 0, skipped: 5 },
      authorObservations: { author_verify: 0, user: 0, skipped: 4 },
      nowAt: { observations: 0, papers: 0 },
    });
    expect(await snapshot(db)).toEqual(before);
  });
});
