// 출처 없는 현 소속 다시 묻기(scripts/request-affiliation-reverify.ts의 본체 — 저자 스펙 §16.5) — PGlite.
//   셈만(기본): 쓰기 0 · 대상 = 출처 없는 서 있는 author_verify 관찰이 있는 저자 중 검증 지남 ∧ 모호 아님 ∧ 이미 줄에 있지 않음
//   --apply: 그 저자들의 profile_refresh_requested_at = 지금 · verify_attempts = 0 — 두 칸만. 그러면 select 갱신 버킷이 집는다.
import { describe, it, expect, beforeEach } from "vitest";
import { asc, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authorIdentityRevisions, authors } from "@/db/schema";
import { observeAuthorAffiliation } from "@/institutions/relations";
import { requestAffiliationReverify } from "@/verify/author/affiliation-reverify";
import { selectAuthorTargets } from "@/verify/author/select";
import { seedAuthor, snapshotOf } from "./author-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const checked = new Date("2026-09-01T00:00:00Z");
const NOW = new Date("2026-11-16T09:00:00Z");
const unsourced = (authorId: string, raw: string) =>
  observeAuthorAffiliation(db, { authorId, raw, validFrom: "2026-10-05", source: "author_verify", evidence: { revisionId: "old", reason: "겹침 3/3", backfill: true } });

async function seed() {
  const s = async (slug: string, over: Partial<typeof authors.$inferInsert> = {}) =>
    (await seedAuthor(db, slug, { papers: 1, over: { identityCheckedAt: checked, identityVerdict: "confirmed", profileSnapshot: snapshotOf(), ...over } })).id;
  const ids = {
    plain: await s("plain"),                                                                       // 대상
    stuck: await s("stuck", { profileRefreshRequestedAt: new Date("2026-11-01T00:00:00Z"), verifyAttempts: 3 }), // 요청이 섰지만 상한 — 대상(다시 세운다)
    queued: await s("queued", { profileRefreshRequestedAt: new Date("2026-11-10T00:00:00Z") }),  // 이미 줄에 있다 — 건너뜀
    amb: await s("amb", { identityVerdict: "ambiguous" }),                                        // 모호 — 건너뜀
    unchecked: await s("unchecked", { identityCheckedAt: null }),                                // 재검증 대기 — 건너뜀
    sourced: await s("sourced"),                                                                  // 출처 있는 관찰뿐 — 대상 아님
    user: await s("user"),                                                                        // 사람 관찰 — 대상 아님
  };
  for (const k of ["plain", "stuck", "queued", "amb", "unchecked"] as const) await unsourced(ids[k], `Lab ${k}`);
  await unsourced(ids.plain, "Lab plain 2"); // 한 저자에 둘 — 저자는 한 번
  await observeAuthorAffiliation(db, { authorId: ids.sourced, raw: "Lab S", validFrom: "2025-01-01", source: "author_verify", evidence: { url: "https://s.org/", quote: "at Lab S" } });
  await observeAuthorAffiliation(db, { authorId: ids.user, raw: "Lab U", validFrom: "2025-01-01", source: "user", evidence: { revertOf: "r" } });
  return ids;
}
const flags = async () => (await db.select({ slug: authors.slug, req: authors.profileRefreshRequestedAt, att: authors.verifyAttempts }).from(authors).orderBy(asc(authors.slug)));

describe("requestAffiliationReverify", () => {
  it("🔴 셈만(기본) — 쓰기 0 · 수를 센다", async () => {
    await seed();
    const before = await flags();
    const r = await requestAffiliationReverify(db, { apply: false, now: NOW });
    expect(r).toEqual({
      apply: false, unsourcedObservations: 6, authors: 5, awaitingAuthors: 0, skippedUnchecked: 1, skippedAmbiguous: 1, alreadyRequested: 1,
      requested: 2, slugs: ["plain", "stuck"],
    });
    expect(await flags()).toEqual(before);
  });

  it("🔴 --apply — 두 칸만(요청 시각 = 지금 · 시도 0) · 갱신 버킷이 집는다 · 다시 돌리면 이미 줄에 있어 건너뛴다", async () => {
    const ids = await seed();
    const r = await requestAffiliationReverify(db, { apply: true, now: NOW });
    expect(r.requested).toBe(2);
    const row = async (id: string) => (await db.select().from(authors).where(eq(authors.id, id)))[0];
    for (const id of [ids.plain, ids.stuck]) expect(await row(id)).toMatchObject({ profileRefreshRequestedAt: NOW, verifyAttempts: 0 });
    expect((await row(ids.queued)).profileRefreshRequestedAt).toEqual(new Date("2026-11-10T00:00:00Z")); // 앞선 요청의 순서를 지킨다
    expect((await row(ids.amb)).profileRefreshRequestedAt).toBeNull();
    const picked = (await selectAuthorTargets(db, 50)).verify.filter((t) => t.mode === "refresh").map((t) => t.slug);
    expect(picked).toEqual(expect.arrayContaining(["plain", "stuck", "queued"]));
    expect(picked).not.toContain("amb");
    const again = await requestAffiliationReverify(db, { apply: true, now: new Date("2026-11-17T00:00:00Z") });
    expect(again).toMatchObject({ requested: 0, alreadyRequested: 3 });
    expect((await row(ids.plain)).profileRefreshRequestedAt).toEqual(NOW);
  });

  it("출처 없는 관찰이 없으면 빈 셈", async () => {
    expect(await requestAffiliationReverify(db, { apply: true })).toMatchObject({ unsourcedObservations: 0, authors: 0, awaitingAuthors: 0, requested: 0, slugs: [] });
  });

  it("🔴 지금 소속이 사람 차례로 열린 저자(2026-11-24 — 인박스 소속 카드)도 요청을 세운다 → 선별 버킷 1이 지금 소속만 묻는 회차(affiliation)로 집는다 · 닫힌 것·모호는 그대로", async () => {
    const s = async (slug: string, over: Partial<typeof authors.$inferInsert> = {}) =>
      (await seedAuthor(db, slug, { papers: 1, over: { identityCheckedAt: checked, identityVerdict: "confirmed", profileSnapshot: snapshotOf(), ...over } })).id;
    const ids = { open: await s("open"), closed: await s("closed"), amb: await s("amb2", { identityVerdict: "ambiguous" }), both: await s("both") };
    const check = (over: Record<string, unknown> = {}) => ({ affiliationCheck: { state: "awaiting", reason: "r", proposed: null, previous: "X", retracted: [], at: "2026-11-16T00:00:00.000Z", ...over } });
    // 원장 행은 요청(NOW)보다 먼저 섰다 — 실제로도 그 소속 확인 뒤에 다시 찾기 요청이 선다(select 버킷 1이 시각을 견준다).
    const at = new Date("2026-11-16T00:00:00Z");
    await db.insert(authorIdentityRevisions).values([
      { authorId: ids.open, action: "profile_set", actor: "llm", createdAt: at, evidence: check() },
      { authorId: ids.closed, action: "profile_set", actor: "llm", createdAt: at, evidence: check({ closed: { by: "user", choice: "unknown", at: "2026-11-17T00:00:00.000Z" } }) },
      { authorId: ids.amb, action: "profile_set", actor: "llm", createdAt: at, evidence: check() },
      { authorId: ids.both, action: "profile_set", actor: "llm", createdAt: at, evidence: check() },
    ]);
    await unsourced(ids.both, "Lab both"); // ①·② 둘 다 — 한 번 센다
    const r = await requestAffiliationReverify(db, { apply: true, now: NOW });
    expect(r).toMatchObject({ authors: 1, awaitingAuthors: 3, skippedAmbiguous: 1, requested: 2, slugs: ["both", "open"] });
    const sel = (await selectAuthorTargets(db, 50, NOW)).verify;
    expect(sel.filter((t) => t.slug === "open" || t.slug === "both").map((t) => [t.slug, t.mode])).toEqual([["both", "affiliation"], ["open", "affiliation"]]);
    expect(sel.map((t) => t.slug)).not.toContain("closed");
  });
});
