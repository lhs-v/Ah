/**
 * POST /api/institutions/aliases/[raw]/revert — 별칭 되돌리기(기관 스펙 §6 표 3행 · §3.3).
 * 저자 identity-revert 동형이되 **인자가 raw 하나**다: 대상은 언제나 "그 raw의 최신 원장 행"이라
 * 스택 규율 위반(409 NEWER_ROW_FIRST) 자체가 생기지 않는다.
 * 대상 판정(D16 — **created_at desc 1행**, id 동률 가르기 없음: id는 random uuid라 삽입 순서를 담지 않는다.
 * 한 트랜잭션이 원장 행을 둘 만들지 않으므로 같은 raw의 동시각 두 행은 생기지 않는다):
 *   최신 행 없음            → 404 NO_REVERTIBLE_ROW
 *   최신 행 action='revert' → **409 REVERT_OF_REVERT_ERROR**(D8 — 되돌리기의 되돌리기 금지.
 *                             T6 canRevert(`action !== "revert"`)와 같은 술어다: 화면과 API가 같은 말을 한다)
 *   최신 행 reverted_by_id 있음 → 404 NO_REVERTIBLE_ROW(경쟁 창·찢어진 원장 방어)
 *   그 밖(promote·reassign·skip) → 되돌린다.
 * actor는 **가르지 않는다**(D8 — rule·llm·user 전부).
 * 복원: before_id → aliases.institution_id · source='manual'(§3.3 명문) + revert 행(actor user) +
 * 원 행 reverted_by_id + 재구축. 예외: 사람 재지정·기관 아님 행의 evidence.prev가 있으면 직전 source·시도 수·결정 시각까지
 * 복원하고, 그 재지정이 만든 새 기관이 비면 지운다(2026-10-04 인박스 — 맨 아래 describe). evidence null 행은 위 규칙 그대로.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, institutionAliases, institutionAliasRevisions, institutions, paperAuthors, paperInstitutions, papers } from "@/db/schema";
import { revertAlias, NEWER_DECISION_ERROR, NO_REVERTIBLE_ROW, REVERT_OF_REVERT_ERROR } from "@/app/api/institutions/aliases/[raw]/revert/logic";
import { reassignAlias } from "@/app/api/institutions/aliases/[raw]/logic";
import { ALIAS_AWAITING_USER } from "@/verify/institution/select";
import { ALIAS_NOT_FOUND } from "@/app/api/institutions/institution-api";

const RAW = "Google DeepMind, London";
const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

async function seedInst(db: TestDb, slug: string) {
  const [i] = await db.insert(institutions).values({ slug, name: slug }).returning();
  return i;
}
async function seedAlias(db: TestDb, institutionId: string | null, source: "pending" | "rule" | "llm" | "manual") {
  await db.insert(institutionAliases).values({ raw: RAW, institutionId, source, layer: "author_affiliation" });
}
async function rev(db: TestDb, v: { action: "promote" | "reassign" | "skip" | "revert"; beforeId: string | null; afterId: string | null; actor?: "rule" | "llm" | "user"; at: Date }) {
  const [r] = await db.insert(institutionAliasRevisions).values({
    raw: RAW, action: v.action, beforeId: v.beforeId, afterId: v.afterId,
    actor: v.actor ?? "llm", reason: "사유", evidence: null, createdAt: v.at,
  }).returning();
  return r;
}
/** RAW를 소속으로 쓰는 논문 1편 — 재구축 결과를 보려면 원천 행이 필요하다. */
async function seedPaper(db: TestDb) {
  const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
  const [a] = await db.insert(authors).values({ name: "A", slug: "a" }).returning();
  await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: 0, affiliation: RAW, affiliations: [RAW] }); // 재구축은 배열을 읽는다(0055)
  return p;
}
const aliasRow = async (db: TestDb) => (await db.select().from(institutionAliases).where(eq(institutionAliases.raw, RAW)))[0];
const revRow = async (db: TestDb, id: string) => (await db.select().from(institutionAliasRevisions).where(eq(institutionAliasRevisions.id, id)))[0];

describe("revertAlias — 검증(무쓰기)", () => {
  it("raw 빈 문자열 400 · 없는 별칭 404 · 원장 행이 하나도 없으면 404", async () => {
    const db = await createTestDb();
    expect((await revertAlias(db, "")).ok).toBe(false);
    expect(await revertAlias(db, RAW)).toEqual({ ok: false, status: 404, error: "not_found", message: ALIAS_NOT_FOUND });
    const i = await seedInst(db, "meta");
    await seedAlias(db, i.id, "llm");
    expect(await revertAlias(db, RAW)).toEqual({ ok: false, status: 404, error: "not_found", message: NO_REVERTIBLE_ROW });
    expect((await aliasRow(db)).source).toBe("llm");
  });

  it("최신 행이 revert면 409 — 되돌리기의 되돌리기 금지(D8 · T6 canRevert와 같은 술어)", async () => {
    const db = await createTestDb();
    const i = await seedInst(db, "meta");
    await seedAlias(db, i.id, "manual");
    const done = await rev(db, { action: "promote", beforeId: null, afterId: i.id, at: at(1) });
    const back = await rev(db, { action: "revert", beforeId: i.id, afterId: null, actor: "user", at: at(2) });
    await db.update(institutionAliasRevisions).set({ revertedById: back.id }).where(eq(institutionAliasRevisions.id, done.id));

    expect(await revertAlias(db, RAW)).toEqual({ ok: false, status: 409, error: REVERT_OF_REVERT_ERROR });
    expect((await aliasRow(db)).institutionId).toBe(i.id);          // 무쓰기
    expect((await db.select().from(institutionAliasRevisions)).length).toBe(2);
  });

  it("최신 행이 이미 되돌려진 상태(찢어진 원장 — 시계 역전·수동 SQL)면 404", async () => {
    const db = await createTestDb();
    const i = await seedInst(db, "meta");
    await seedAlias(db, i.id, "manual");
    const back = await rev(db, { action: "revert", beforeId: null, afterId: null, actor: "user", at: at(1) });
    const latest = await rev(db, { action: "reassign", beforeId: null, afterId: i.id, actor: "user", at: at(2) });
    await db.update(institutionAliasRevisions).set({ revertedById: back.id }).where(eq(institutionAliasRevisions.id, latest.id));

    expect(await revertAlias(db, RAW)).toEqual({ ok: false, status: 404, error: "not_found", message: NO_REVERTIBLE_ROW });
  });
});

describe("revertAlias — 복원", () => {
  it("최신 행의 before_id 복원 · source=manual · revert 행 · 원 행 reverted_by_id · 재구축", async () => {
    const db = await createTestDb();
    const meta = await seedInst(db, "meta");
    const dm = await seedInst(db, "google-deepmind");
    await seedAlias(db, dm.id, "manual");
    const p = await seedPaper(db);
    const older = await rev(db, { action: "promote", beforeId: null, afterId: meta.id, at: at(1) });
    const latest = await rev(db, { action: "reassign", beforeId: meta.id, afterId: dm.id, actor: "user", at: at(2) });

    const r = await revertAlias(db, RAW);
    expect(r).toMatchObject({ ok: true, raw: RAW, restoredId: meta.id, links: 1 });

    const alias = await aliasRow(db);
    expect(alias.institutionId).toBe(meta.id);
    expect(alias.source).toBe("manual");
    expect(alias.decidedAt).toBeInstanceOf(Date);

    expect((await revRow(db, latest.id)).revertedById).toBe((r as { revisionId: string }).revisionId);
    expect((await revRow(db, older.id)).revertedById).toBeNull(); // 아래 행은 그대로 — 한 겹만 벗긴다
    const back = await revRow(db, (r as { revisionId: string }).revisionId);
    expect(back).toMatchObject({ action: "revert", actor: "user", beforeId: dm.id, afterId: meta.id, reason: `사용자 되돌리기 #${latest.id}` });

    const links = await db.select().from(paperInstitutions).where(eq(paperInstitutions.paperId, p.id));
    expect(links).toEqual([{ paperId: p.id, institutionId: meta.id, via: "author_affiliation", authorCount: 1 }]);
  });

  it("바로 다시 부르면 409 — 한 겹만 벗겨진다(다시 손대려면 재지정·repromote가 길이다, D8)", async () => {
    const db = await createTestDb();
    const meta = await seedInst(db, "meta");
    const dm = await seedInst(db, "google-deepmind");
    await seedAlias(db, dm.id, "manual");
    await rev(db, { action: "promote", beforeId: null, afterId: meta.id, at: at(1) });
    await rev(db, { action: "reassign", beforeId: meta.id, afterId: dm.id, actor: "user", at: at(2) });

    expect((await revertAlias(db, RAW) as { restoredId: string | null }).restoredId).toBe(meta.id);
    expect(await revertAlias(db, RAW)).toEqual({ ok: false, status: 409, error: REVERT_OF_REVERT_ERROR });
  });

  it("승격 되돌리기는 before_id null(=미접힘)을 복원하고 링크가 사라진다 · source는 manual로 남는다(§3.3)", async () => {
    const db = await createTestDb();
    const meta = await seedInst(db, "meta");
    await seedAlias(db, meta.id, "llm");
    const p = await seedPaper(db);
    await rev(db, { action: "promote", beforeId: null, afterId: meta.id, at: at(1) });

    const r = await revertAlias(db, RAW);
    expect(r).toMatchObject({ ok: true, restoredId: null, links: 0 });
    const alias = await aliasRow(db);
    expect(alias.institutionId).toBeNull();
    expect(alias.source).toBe("manual"); // 다시 자동 판정을 받으려면 repromote가 필요하다(§6 표 4행)
    expect(await db.select().from(paperInstitutions).where(eq(paperInstitutions.paperId, p.id))).toEqual([]);
  });

  it("actor는 가르지 않는다 — rule 판정 행도 사람이 무를 수 있다(D8)", async () => {
    const db = await createTestDb();
    const meta = await seedInst(db, "meta");
    await seedAlias(db, meta.id, "rule");
    await rev(db, { action: "promote", beforeId: null, afterId: meta.id, actor: "rule", at: at(1) });
    expect((await revertAlias(db, RAW)).ok).toBe(true);
    expect((await aliasRow(db)).institutionId).toBeNull();
  });
});

// 2026-10-04 인박스 — 사람 재지정·"기관 아님"은 원장 evidence.prev에 직전 상태를 남기고, 되돌리기가 그것을 통째로 복원한다.
// 자동 처리가 포기한 표기(pending ∧ 시도 ≥ 상한)를 인박스에서 판단한 뒤 되돌리면 인박스 대기(ALIAS_AWAITING_USER)로 돌아간다.
describe("revertAlias — 사람 판정의 직전 상태 복원(evidence.prev)", () => {
  const awaiting = async (db: TestDb) =>
    (await db.select({ raw: institutionAliases.raw }).from(institutionAliases).where(ALIAS_AWAITING_USER)).map((r) => r.raw);
  async function seedGivenUp(db: TestDb) {
    await db.insert(institutionAliases).values({ raw: RAW, institutionId: null, source: "pending", layer: "author_affiliation", verifyAttempts: 3 });
  }

  it("포기된 표기를 기존 기관으로 재지정 → 되돌리기 — pending·시도 3·결정 시각 null로, 다시 인박스 대기", async () => {
    const db = await createTestDb();
    const meta = await seedInst(db, "meta");
    await seedGivenUp(db);
    await seedPaper(db);
    expect((await reassignAlias(db, RAW, { institutionId: meta.id })).ok).toBe(true);
    expect(await awaiting(db)).toEqual([]);

    const r = await revertAlias(db, RAW);
    expect(r).toMatchObject({ ok: true, restoredId: null, links: 0, removedInstitution: false });
    const alias = await aliasRow(db);
    expect([alias.institutionId, alias.source, alias.verifyAttempts, alias.decidedAt]).toEqual([null, "pending", 3, null]);
    expect(await awaiting(db)).toEqual([RAW]);
    expect(await db.select().from(institutions).where(eq(institutions.id, meta.id))).toHaveLength(1); // 기존 기관은 그대로
  });

  it("포기된 표기를 기관 아님 → 되돌리기 — 같은 복원", async () => {
    const db = await createTestDb();
    await seedGivenUp(db);
    expect((await reassignAlias(db, RAW, { institutionId: null })).ok).toBe(true);
    expect(await awaiting(db)).toEqual([]);
    expect((await revertAlias(db, RAW)).ok).toBe(true);
    expect(await awaiting(db)).toEqual([RAW]);
  });

  it("직전 상태가 llm 판정이면 그 source·기관·결정 시각으로", async () => {
    const db = await createTestDb();
    const meta = await seedInst(db, "meta");
    const dm = await seedInst(db, "google-deepmind");
    const decided = new Date("2026-09-01T00:00:00Z");
    await db.insert(institutionAliases).values({ raw: RAW, institutionId: meta.id, source: "llm", layer: "author_affiliation", verifyAttempts: 1, decidedAt: decided });
    await reassignAlias(db, RAW, { institutionId: dm.id });
    await revertAlias(db, RAW);
    const alias = await aliasRow(db);
    expect([alias.institutionId, alias.source, alias.verifyAttempts, alias.decidedAt?.toISOString()]).toEqual([meta.id, "llm", 1, decided.toISOString()]);
  });

  it("새 기관을 만든 재지정 → 되돌리기 — 빈 새 기관은 지운다", async () => {
    const db = await createTestDb();
    await seedGivenUp(db);
    await seedPaper(db);
    const made = await reassignAlias(db, RAW, { newInstitution: { name: "Fresh Lab" } });
    expect(made).toMatchObject({ ok: true, slug: "fresh-lab", links: 1 });

    const r = await revertAlias(db, RAW);
    expect(r).toMatchObject({ ok: true, links: 0, removedInstitution: true });
    expect(await db.select().from(institutions)).toEqual([]);
    expect(await awaiting(db)).toEqual([RAW]);
  });

  it("새 기관에 그 사이 다른 표기가 붙었으면 남긴다", async () => {
    const db = await createTestDb();
    await seedGivenUp(db);
    const made = await reassignAlias(db, RAW, { newInstitution: { name: "Fresh Lab" } });
    const id = (made as { institutionId: string }).institutionId;
    await db.insert(institutionAliases).values({ raw: "Fresh Lab, Paris", institutionId: id, source: "manual", layer: "author_affiliation" });

    expect(await revertAlias(db, RAW)).toMatchObject({ ok: true, removedInstitution: false });
    expect(await db.select().from(institutions).where(eq(institutions.id, id))).toHaveLength(1);
  });
});

// 최종 리뷰 S4 — 인박스 카드의 되돌리기는 "그 결정"만 무른다: PATCH 응답의 revisionId를 싣고, 그 행이 최신이 아니면 409.
describe("revertAlias — revisionId(그 결정인지 확인)", () => {
  it("그 뒤에 다른 결정이 있으면 409(무쓰기) · 그 결정이 최신이면 되돌린다 · 없으면(표) 지금처럼 최신 행", async () => {
    const db = await createTestDb();
    const meta = await seedInst(db, "meta");
    const dm = await seedInst(db, "google-deepmind");
    await db.insert(institutionAliases).values({ raw: RAW, institutionId: null, source: "pending", layer: "author_affiliation", verifyAttempts: 3 });
    const first = await reassignAlias(db, RAW, { institutionId: meta.id }); // 인박스 카드의 결정
    const second = await reassignAlias(db, RAW, { institutionId: dm.id });  // 그 뒤 기관 페이지 표의 결정
    if (!first.ok || !second.ok) throw new Error("seed");

    expect(await revertAlias(db, RAW, first.revisionId)).toEqual({ ok: false, status: 409, error: NEWER_DECISION_ERROR });
    expect((await aliasRow(db)).institutionId).toBe(dm.id); // 무쓰기
    expect(await revertAlias(db, RAW, second.revisionId)).toMatchObject({ ok: true, restoredId: meta.id });
    expect((await aliasRow(db)).institutionId).toBe(meta.id);
  });
  it("revisionId 형식 오류는 400(DB에 묻기 전)", async () => {
    const db = await createTestDb();
    expect(await revertAlias(db, RAW, "not-a-uuid")).toMatchObject({ ok: false, status: 400 });
    expect(await revertAlias(db, RAW, 7)).toMatchObject({ ok: false, status: 400 });
  });
  it("route는 본문 { revisionId }를 logic에 넘기고, 본문이 없으면(표) 넘기지 않는다", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync("src/app/api/institutions/aliases/[raw]/revert/route.ts", "utf8");
    expect(src).toContain("revertAlias(db, raw, revisionId)");
    expect(src).toContain("await req.json().catch(() => null)");
  });
});
