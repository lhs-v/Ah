// 날짜 있는 관계(entity_relations — 기관 스펙 §16) 쓰기 모듈 relations.ts — PGlite. 캐시 둘(authors.current_affiliation · institutions.parent_id·
// merged_into_id)이 관계에서만 서는지, 같은 관찰이 한 번인지, 대체·닫기·철회와 읽기 두 함수를 본다.
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, entityRelations, institutions } from "@/db/schema";
import {
  addAuthorObservations, createInstitution, dateOf, deleteInstitutionRelations, extendObservationEvidence, loadAuthorObservations, loadInstitutionRelations,
  observationSamePage, observeAuthorAffiliation, recordInstitutionRelation, replacePaperObservations, revertAuthorAffiliation, type AuthorObservationInput,
} from "@/institutions/relations";
import { seedAuthorRow, seedInstitution, seedPaper } from "./fixture";
import { cmpStr } from "@/lib/cmp";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

const currentOf = async (authorId: string) => (await db.select({ v: authors.currentAffiliation }).from(authors).where(eq(authors.id, authorId)))[0].v;
const instRow = async (id: string) => (await db.select().from(institutions).where(eq(institutions.id, id)))[0];
const verify = (authorId: string, raw: string, validFrom: string | null, over: Partial<AuthorObservationInput> = {}): AuthorObservationInput =>
  ({ authorId, raw, validFrom, source: "author_verify", ...over });

describe("저자 관찰 → 현 소속 캐시", () => {
  it("캐시 = 서 있는 author_verify|user 관찰 중 최신(valid_from 내림 → 적은 순) · 논문 출처 관찰은 캐시에 닿지 않는다 · 같은 관찰은 한 번", async () => {
    const a = await seedAuthorRow(db, "kingma", { currentAffiliation: "옛 값(관찰 없음)" });
    const p = await seedPaper(db, { title: "Adam" });

    const first = await observeAuthorAffiliation(db, verify(a, " University of Amsterdam ", "2026-09-01", { evidence: { revisionId: "r1" } }));
    expect(first).toMatchObject({ inserted: true, currentAffiliation: "University of Amsterdam" }); // trim · 옛 캐시 값을 관찰이 대신한다
    // 더 이른 날짜의 관찰은 캐시를 바꾸지 않는다
    await observeAuthorAffiliation(db, verify(a, "Old Lab", "2025-01-01"));
    expect(await currentOf(a)).toBe("University of Amsterdam");
    // 논문 출처 관찰은 더 늦어도 캐시에 닿지 않는다
    await addAuthorObservations(db, [{ authorId: a, raw: "OpenAI", validFrom: "2026-10-01", source: "paper_version", paperId: p, paperVersion: "v9" }]);
    expect(await currentOf(a)).toBe("University of Amsterdam");
    // 같은 날 두 관찰 — 나중에 적은 것이 이긴다(같은 트랜잭션 안에서도 쓴 순서 — clock_timestamp)
    const same = await addAuthorObservations(db, [verify(a, "Google", "2026-11-16"), { ...verify(a, "Anthropic", "2026-11-16"), source: "user" }]);
    expect(same.inserted).toBe(2);
    expect(await currentOf(a)).toBe("Anthropic");
    // 같은 관찰(저자·표기·날짜·출처·논문·판)은 한 번 — 서 있던 행의 id를 돌려준다
    const again = await observeAuthorAffiliation(db, verify(a, "Google", "2026-11-16"));
    expect(again.inserted).toBe(false);
    expect(again.id).toBe(same.ids[0]);
    expect((await loadAuthorObservations(db, [a])).map((o) => [o.raw, o.validFrom, o.source])).toEqual([
      ["Old Lab", "2025-01-01", "author_verify"],
      ["University of Amsterdam", "2026-09-01", "author_verify"],
      ["OpenAI", "2026-10-01", "paper_version"],
      ["Google", "2026-11-16", "author_verify"],
      ["Anthropic", "2026-11-16", "user"],
    ]);
  });

  it("되돌리기(revertAuthorAffiliation) — 그 원장 행이 세운 관찰을 철회하고 restored를 user 관찰로 다시 세운다 · restored가 null이면 자기 id로 철회 · 관찰이 없던 행은 그대로", async () => {
    const a = await seedAuthorRow(db, "a");
    await observeAuthorAffiliation(db, verify(a, "Uni A", "2026-09-01", { evidence: { revisionId: "rev-1" } }));
    const b = await observeAuthorAffiliation(db, verify(a, "Uni B", "2026-10-01", { evidence: { revisionId: "rev-2" } }));
    expect(await currentOf(a)).toBe("Uni B");

    const at = new Date("2026-11-16T03:00:00Z");
    expect(await revertAuthorAffiliation(db, { authorId: a, revisionId: "rev-2", restored: "Uni A", at }))
      .toEqual({ currentAffiliation: "Uni A", retracted: 1, observed: true });
    const all = await loadAuthorObservations(db, [a], { includeSuperseded: true });
    const user = all.find((o) => o.source === "user")!;
    expect(user).toMatchObject({ raw: "Uni A", validFrom: "2026-11-16", evidence: { revertOf: "rev-2" }, supersededBy: null });
    expect(all.find((o) => o.id === b.id)!.supersededBy).toBe(user.id);
    expect((await loadAuthorObservations(db, [a])).map((o) => o.raw)).toEqual(["Uni A", "Uni A"]); // 철회된 관찰은 기본 읽기에서 빠진다

    // 교정(correct) 되돌리기처럼 관찰을 세우지 않은 행 — 현 소속이 이미 restored면 아무것도 쓰지 않는다
    expect(await revertAuthorAffiliation(db, { authorId: a, revisionId: "rev-9", restored: "Uni A", at }))
      .toEqual({ currentAffiliation: "Uni A", retracted: 0, observed: false });

    // 소속이 없던 저자에게 검증기가 처음 소속을 세웠고 사람이 되돌린다 — 대체할 값이 없어 자기 id로 철회, 캐시 null
    const c = await seedAuthorRow(db, "c");
    const only = await observeAuthorAffiliation(db, verify(c, "Wrong Inc", "2026-11-01", { evidence: { revisionId: "rev-c" } }));
    expect(await revertAuthorAffiliation(db, { authorId: c, revisionId: "rev-c", restored: null, at }))
      .toEqual({ currentAffiliation: null, retracted: 1, observed: false });
    const [row] = await db.select().from(entityRelations).where(eq(entityRelations.id, only.id));
    expect(row.supersededBy).toBe(only.id);
    expect(await currentOf(c)).toBeNull();
  });

  it("replacePaperObservations — 논문의 논문 출처 관찰을 통째로 맞춘다(지난 읽기의 관찰은 지우고, 있는 것은 두고, 철회된 키는 다시 세우지 않는다)", async () => {
    const a = await seedAuthorRow(db, "a");
    const b = await seedAuthorRow(db, "b");
    const p = await seedPaper(db, { title: "P" });
    const other = await seedPaper(db, { title: "Other" });
    const obs = (authorId: string, raw: string, source: "paper_version" | "now_at" = "paper_version", paperId = p): AuthorObservationInput =>
      ({ authorId, raw, validFrom: "2017-01-30", source, paperId, paperVersion: "v9", evidence: { printed: raw } });

    expect(await replacePaperObservations(db, p, [obs(a, "OpenAI"), obs(b, "DeepMind", "now_at"), obs(a, "OpenAI")]))
      .toEqual({ inserted: 2, removed: 0, refreshed: 0, bySource: { paper_version: 1, now_at: 1 } });
    await replacePaperObservations(db, other, [obs(a, "Elsewhere", "paper_version", other)]);
    const kept = (await loadAuthorObservations(db, [a])).find((o) => o.raw === "OpenAI")!;

    // 다시 읽기 — OpenAI는 그대로(같은 id), DeepMind는 사라지고, Anthropic이 새로 선다. 다른 논문의 관찰은 무접촉.
    expect(await replacePaperObservations(db, p, [obs(a, "OpenAI"), obs(b, "Anthropic")]))
      .toEqual({ inserted: 1, removed: 1, refreshed: 0, bySource: { paper_version: 1 } });
    const now = await loadAuthorObservations(db, [a, b]);
    expect(now.map((o) => [o.raw, o.paperId === p])).toEqual([["OpenAI", true], ["Elsewhere", false], ["Anthropic", true]]);
    expect(now.find((o) => o.raw === "OpenAI")!.id).toBe(kept.id);

    // 사람이 철회한 관찰은 다시 읽어도 되살리지 않는다
    await db.update(entityRelations).set({ supersededBy: kept.id }).where(eq(entityRelations.id, kept.id));
    expect(await replacePaperObservations(db, p, [obs(a, "OpenAI"), obs(b, "Anthropic")])).toMatchObject({ inserted: 0, removed: 0 });
    expect((await loadAuthorObservations(db, [a])).map((o) => o.raw)).toEqual(["Elsewhere"]);

    await expect(replacePaperObservations(db, p, [obs(a, "X", "paper_version", other)])).rejects.toThrow(/다른 논문/);
  });

  // 11-16 근거 칸 samePage(함께 적힘 규칙의 재료): 근거 칸이 생기기 전에 적힌 관찰을 다시 읽으면 서 있는 같은 관찰의 근거가 새 값이 된다.
  it("replacePaperObservations — 서 있는 같은 키의 관찰은 그대로 두고 근거만 새 읽기에 맞춘다(refreshed) · 같은 근거면 쓰지 않는다 · 철회된 행은 손대지 않는다", async () => {
    const a = await seedAuthorRow(db, "kingma");
    const p = await seedPaper(db, { title: "Adam" });
    const v9 = (evidence: Record<string, unknown>): AuthorObservationInput =>
      ({ authorId: a, raw: "OpenAI", validFrom: "2017-01-30", source: "paper_version", paperId: p, paperVersion: "v9", evidence });
    await replacePaperObservations(db, p, [v9({ printed: "University of Amsterdam, OpenAI", kind: "affiliation", unit: null })]);
    const before = (await loadAuthorObservations(db, [a]))[0];
    expect(observationSamePage(before.evidence)).toBeNull(); // 옛 관찰 — 그 쪽의 주 소속을 모른다
    const fresh = { printed: "University of Amsterdam, OpenAI", kind: "affiliation", unit: null, samePage: ["University of Amsterdam", "OpenAI"] };
    expect(await replacePaperObservations(db, p, [v9(fresh)])).toMatchObject({ inserted: 0, removed: 0, refreshed: 1 });
    const after = (await loadAuthorObservations(db, [a]))[0];
    expect(after.id).toBe(before.id);
    expect(observationSamePage(after.evidence)).toEqual(["University of Amsterdam", "OpenAI"]);
    // 키 순서만 다른 같은 근거(jsonb는 키 순서를 바꿔 돌려준다)는 다시 쓰지 않는다
    expect(await replacePaperObservations(db, p, [v9({ samePage: ["University of Amsterdam", "OpenAI"], unit: null, kind: "affiliation", printed: "University of Amsterdam, OpenAI" })]))
      .toMatchObject({ refreshed: 0 });
    await db.update(entityRelations).set({ supersededBy: after.id }).where(eq(entityRelations.id, after.id));
    expect(await replacePaperObservations(db, p, [v9({ printed: "x" })])).toMatchObject({ inserted: 0, refreshed: 0 });
  });

  it("extendObservationEvidence — 서 있는 논문 출처 관찰의 근거에 칸을 보탠다(있던 칸은 그대로) · 현 소속 관찰·철회 행은 건너뛴다 · observationSamePage 형식", async () => {
    const a = await seedAuthorRow(db, "kingma");
    const p = await seedPaper(db, { title: "Adam" });
    await replacePaperObservations(db, p, [{ authorId: a, raw: "OpenAI", validFrom: "2017-01-30", source: "paper_version", paperId: p, paperVersion: "v9", evidence: { printed: "Amsterdam, OpenAI" } }]);
    const { ids: [verifyId] } = await addAuthorObservations(db, [verify(a, "Anthropic", "2026-11-01")]);
    const obs = (await loadAuthorObservations(db, [a])).find((o) => o.source === "paper_version")!;
    expect(await extendObservationEvidence(db, [
      { id: obs.id, evidence: { samePage: ["University of Amsterdam", "OpenAI"] } },
      { id: verifyId, evidence: { samePage: ["X"] } },
    ])).toEqual({ updated: 1 });
    const got = (await loadAuthorObservations(db, [a])).find((o) => o.id === obs.id)!;
    expect(got.evidence).toEqual({ printed: "Amsterdam, OpenAI", samePage: ["University of Amsterdam", "OpenAI"] });
    expect((await loadAuthorObservations(db, [a])).find((o) => o.id === verifyId)!.evidence).toBeNull();
    expect(observationSamePage({ samePage: [] })).toBeNull();
    expect(observationSamePage({ samePage: ["A", 3] })).toBeNull();
    expect(observationSamePage({ samePage: [" A ", "B"] })).toEqual(["A", "B"]);
    expect(observationSamePage(null)).toBeNull();
  });

  it("DB 제약 — 저자 관찰에 기관 id·논문 출처가 아닌 관찰에 논문·판 없는 paper_version은 들어가지 않는다", async () => {
    const a = await seedAuthorRow(db, "a");
    const g = await seedInstitution(db, "google");
    const p = await seedPaper(db, { title: "P" });
    const base = { subjectKind: "author" as const, subjectId: a, kind: "affiliated_with" as const, source: "author_verify" as const };
    await expect(db.insert(entityRelations).values({ ...base, objectRaw: "Google", objectInstitutionId: g })).rejects.toThrow();
    await expect(db.insert(entityRelations).values({ ...base, objectRaw: "Google", paperId: p })).rejects.toThrow();
    await expect(db.insert(entityRelations).values({ ...base, objectRaw: "Google", source: "paper_version", paperId: p })).rejects.toThrow();
    await expect(db.insert(entityRelations).values({ ...base, objectRaw: "  " })).rejects.toThrow();
    await expect(db.insert(entityRelations).values({ ...base, objectRaw: "G", validFrom: "2026-02-01", validTo: "2026-01-01" })).rejects.toThrow();
    await expect(db.insert(entityRelations).values({
      subjectKind: "institution", subjectId: g, kind: "part_of", objectInstitutionId: g, source: "llm",
    })).rejects.toThrow(); // 자기 자신의 상위
    await expect(db.insert(entityRelations).values({ ...base, objectRaw: "Google", kind: "part_of" as never })).rejects.toThrow();
    expect(await db.select().from(entityRelations)).toEqual([]);
  });
});

describe("기관 관계 → parent_id·merged_into_id 캐시", () => {
  it("part_of·merged_into가 캐시를 세운다 · 다른 상위를 적으면 앞 관계를 대체(기본) · 같은 상위는 다시 세우지 않는다 · 칸은 쓴 종류 하나만 맞춘다", async () => {
    const google = await seedInstitution(db, "google");
    const alphabet = await seedInstitution(db, "alphabet");
    const gdm = await seedInstitution(db, "google-deepmind");
    const brain = await seedInstitution(db, "google-brain", { parentId: google }); // 관계 행 없는 옛 캐시 값

    const merged = await recordInstitutionRelation(db, { subjectId: brain, kind: "merged_into", objectId: gdm, validFrom: "2023-04-20", source: "seed" });
    expect(merged).toMatchObject({ inserted: true, skipped: false });
    expect(await instRow(brain)).toMatchObject({ mergedIntoId: gdm, parentId: google }); // merged_into 쓰기는 parent_id(옛 값)를 건드리지 않는다

    const p1 = await recordInstitutionRelation(db, { subjectId: gdm, kind: "part_of", objectId: google, source: "seed" });
    expect((await instRow(gdm)).parentId).toBe(google);
    const sameAgain = await recordInstitutionRelation(db, { subjectId: gdm, kind: "part_of", objectId: google, source: "llm" });
    expect(sameAgain).toEqual({ id: p1.id, inserted: false, skipped: false });

    const p2 = await recordInstitutionRelation(db, { subjectId: gdm, kind: "part_of", objectId: alphabet, source: "llm", evidence: { batchId: "b1" } });
    expect((await instRow(gdm)).parentId).toBe(alphabet);
    const rels = await loadInstitutionRelations(db, { institutionIds: [gdm], includeSuperseded: true });
    expect(rels.filter((r) => r.subjectId === gdm).map((r) => [r.objectId, r.source, r.supersededBy, r.current])).toEqual([
      [google, "seed", p2.id, false], [alphabet, "llm", null, true],
    ]);
    // 기본 읽기는 대체된 행을 뺀다 · 목적어로 걸린 관계(brain → gdm)도 함께 온다
    expect((await loadInstitutionRelations(db, { institutionIds: [gdm] })).map((r) => [r.subjectId, r.kind, r.objectId])).toEqual(
      [[brain, "merged_into", gdm], [gdm, "part_of", alphabet]].sort((x, y) => cmpStr(x[0], y[0])), // 주어 id 오름(uuid — 소문자 hex라 코드유닛 순서와 같다)
    );
  });

  it("prior end — 끝난 관계는 새 관계의 시작일로 닫힌다(캐시는 새 관계) · 날짜 없이는 던진다 · ifAbsent는 관계 행이 있었거나 캐시가 다르면 건너뛴다", async () => {
    const a = await seedInstitution(db, "a");
    const b = await seedInstitution(db, "b");
    const x = await seedInstitution(db, "x");
    await recordInstitutionRelation(db, { subjectId: x, kind: "part_of", objectId: a, validFrom: "2020-01-01", source: "llm" });
    await expect(recordInstitutionRelation(db, { subjectId: x, kind: "part_of", objectId: b, source: "user" }, { prior: "end" })).rejects.toThrow(/valid_from/);
    await recordInstitutionRelation(db, { subjectId: x, kind: "part_of", objectId: b, validFrom: "2024-06-01", source: "user" }, { prior: "end" });
    expect((await instRow(x)).parentId).toBe(b);
    expect((await loadInstitutionRelations(db, { institutionIds: [x] })).map((r) => [r.objectId, r.validFrom, r.validTo, r.current])).toEqual([
      [a, "2020-01-01", "2024-06-01", false], [b, "2024-06-01", null, true],
    ]);

    // ifAbsent — 이 종류의 관계 행이 한 번이라도 있었으면 건너뛴다
    expect(await recordInstitutionRelation(db, { subjectId: x, kind: "part_of", objectId: a, source: "seed" }, { ifAbsent: true }))
      .toEqual({ id: null, inserted: false, skipped: true });
    // 관계 행이 없고 캐시가 다른 값이면 건너뛰고, 같거나 비었으면 적는다
    const y = await seedInstitution(db, "y", { parentId: b });
    expect((await recordInstitutionRelation(db, { subjectId: y, kind: "part_of", objectId: a, source: "seed" }, { ifAbsent: true })).skipped).toBe(true);
    expect((await instRow(y)).parentId).toBe(b);
    expect((await recordInstitutionRelation(db, { subjectId: y, kind: "part_of", objectId: b, source: "seed" }, { ifAbsent: true })).inserted).toBe(true);
    const z = await seedInstitution(db, "z");
    expect((await recordInstitutionRelation(db, { subjectId: z, kind: "spun_out_of", objectId: a, validFrom: "2021-03-01", source: "llm" }, { ifAbsent: true })).inserted).toBe(true);
    expect(await instRow(z)).toMatchObject({ parentId: null, mergedIntoId: null }); // 기록만 하는 관계는 캐시가 없다
  });

  it("createInstitution — 행 + 관계(출처·근거)로 상위·흡수가 서고 · deleteInstitutionRelations는 주어 쪽을, FK cascade는 목적어 쪽을 지운다 · 읽기는 지워진 주어를 뺀다", async () => {
    const google = await seedInstitution(db, "google");
    const { id } = await createInstitution(db, { slug: "google-ar", name: "Google AR", parentId: google, mergedIntoId: null, source: "user", evidence: { raw: "Google AR" } });
    expect(await instRow(id)).toMatchObject({ slug: "google-ar", parentId: google, mergedIntoId: null });
    expect((await loadInstitutionRelations(db)).map((r) => [r.subjectId, r.kind, r.objectId, r.source, r.evidence])).toEqual([
      [id, "part_of", google, "user", { raw: "Google AR" }],
    ]);
    const child = await createInstitution(db, { slug: "ar-lab", name: "AR Lab", parentId: id, mergedIntoId: null, source: "llm" });

    // 별칭 되돌리기의 빈 새 기관 삭제 흉내 — 하위부터: 지우기 직전에 주어 쪽 관계를 지운다
    expect(await deleteInstitutionRelations(db, child.id)).toBe(1);
    await db.delete(institutions).where(eq(institutions.id, child.id));
    expect(await deleteInstitutionRelations(db, id)).toBe(1);
    await db.delete(institutions).where(eq(institutions.id, id));
    expect(await loadInstitutionRelations(db, { includeSuperseded: true })).toEqual([]);
    expect(await db.select().from(entityRelations)).toEqual([]);

    // 목적어가 지워지면 그 관계도 간다(FK cascade) · 주어가 지워진 관계는 읽기에서 빠진다(다형 — FK 없음)
    const lab = await createInstitution(db, { slug: "lab", name: "Lab", parentId: google, mergedIntoId: null, source: "llm" });
    await db.update(institutions).set({ parentId: null }).where(eq(institutions.id, lab.id));
    await db.delete(institutions).where(eq(institutions.id, google));
    expect(await db.select().from(entityRelations)).toEqual([]);
    const orphanSubject = await seedInstitution(db, "orphan");
    const target = await seedInstitution(db, "target");
    await recordInstitutionRelation(db, { subjectId: orphanSubject, kind: "renamed_to", objectId: target, source: "llm" });
    await db.delete(institutions).where(eq(institutions.id, orphanSubject));
    expect(await loadInstitutionRelations(db)).toEqual([]);
    expect(await db.select().from(entityRelations)).toHaveLength(1);
  });

  it("dateOf — timestamp의 UTC 날짜", () => {
    expect(dateOf(new Date("2026-11-16T23:30:00Z"))).toBe("2026-11-16");
    expect(dateOf(new Date("2026-11-16T00:10:00+09:00"))).toBe("2026-11-15");
  });
});
