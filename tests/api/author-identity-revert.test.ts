/**
 * POST /api/authors/[id]/identity-revert { revisionId } — 원장 행 단위 되돌리기(저자 스펙 §5.3).
 * 대상 술어: actor='llm' ∧ action ∈ {verify, correct, profile_set} ∧ reverted_by_id IS NULL ∧ 같은 저자.
 * **최신 행부터(스택)** — 뒤에 선 미되돌림 llm 행이 있으면 409 무쓰기.
 * before 스냅샷의 6키만 authors에 복원(대칭 — 옛 id는 alias에서 빠지고 현 id는 alias에 안 들어간다).
 * correct 되돌리기는 추가로 C 컬럼 null + identity_verdict 'reverted'. 원장 revert 행(before=현재·
 * after=복원값·actor user·reason "사용자 되돌리기 #<원 id>") + 원 행 reverted_by_id. **identity_checked_at
 * 유지**(최초 버킷 재선정 = 자동 재교정 루프 차단).
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, authorIdentityRevisions, type IdentitySnapshot } from "@/db/schema";
import { HUMAN_AFTER, NEWER_ROW_FIRST, revertIdentityRevision } from "@/app/api/authors/[id]/identity-revert/logic";

const NIL = "00000000-0000-0000-0000-000000000000";
const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

/** 러너가 confirmed 판정 + 표시명 정규화("I. Sutskever"→"Ilya Sutskever")까지 마친 상태의 저자. */
async function seedNormalized(db: TestDb) {
  const [a] = await db.insert(authors).values({
    name: "Ilya Sutskever", slug: "i-sutskever", aliases: ["I. Sutskever"],
    s2AuthorId: "1701686", s2IdAliases: [],
    currentAffiliation: "SSI", links: [{ kind: "homepage", url: "https://ssi.inc", reason: "홈페이지" }],
    hIndex: 74, paperCount: 100, citationCount: 500000, authorFetchedAt: at(1),
    identityVerdict: "confirmed", identityCheckedAt: at(2), verifyAttempts: 0,
  }).returning();
  return a;
}

/** 러너가 mismatch+후보로 교정한 상태의 저자(옛 id 39589154 → 새 id 777, 이후 주간 수확이 새 지표를 채움). */
async function seedCorrected(db: TestDb) {
  const [a] = await db.insert(authors).values({
    name: "Naman Goyal", slug: "naman-goyal", aliases: [],
    s2AuthorId: "777", s2IdAliases: ["39589154"],
    hIndex: 30, paperCount: 80, citationCount: 9000, authorFetchedAt: at(3),
    s2Affiliations: ["Meta"], s2Homepage: "https://ng.example",
    profileSnapshot: { fetchedAt: at(3).toISOString(), hIndex: 30, paperCount: 80, citationCount: 9000, truncated: false, topCited: [], recent: [] },
    profileSnapshotAtRefresh: null,
    identityVerdict: "corrected", identityCheckedAt: at(2), verifyAttempts: 0,
  }).returning();
  return a;
}

type Action = "verify" | "correct" | "profile_set" | "revert";
async function rev(
  db: TestDb, authorId: string,
  opts: { action: Action; actor?: "llm" | "user"; before: IdentitySnapshot | null; after?: IdentitySnapshot | null; at: Date; revertedById?: string | null },
) {
  const [r] = await db.insert(authorIdentityRevisions).values({
    authorId, action: opts.action, actor: opts.actor ?? "llm",
    verdict: opts.action === "correct" ? "corrected" : opts.action === "verify" ? "confirmed" : null,
    before: opts.before, after: opts.after ?? null, reason: "llm 사유", evidence: null,
    createdAt: opts.at, revertedById: opts.revertedById ?? null,
  }).returning();
  return r;
}

const snap = (p: Partial<IdentitySnapshot>): IdentitySnapshot => ({
  s2AuthorId: null, s2IdAliases: [], name: "", aliases: [], currentAffiliation: null, links: null, ...p,
});

async function authorRow(db: TestDb, id: string) {
  const [row] = await db.select().from(authors).where(eq(authors.id, id));
  return row;
}
async function revRow(db: TestDb, id: string) {
  const [row] = await db.select().from(authorIdentityRevisions).where(eq(authorIdentityRevisions.id, id));
  return row;
}

describe("revertIdentityRevision — 검증", () => {
  it("authorId(경로) uuid 아님 404 not_found · revisionId(본문) uuid 아님 400 · 없는 저자 404", async () => {
    const db = await createTestDb();
    expect(await revertIdentityRevision(db, "x", NIL)).toEqual({ ok: false, status: 404, error: "not_found" }); // 경로 id 형식 오류 = 404(감사 A74)
    expect(await revertIdentityRevision(db, NIL, "x")).toMatchObject({ ok: false, status: 400 });
    const r = await revertIdentityRevision(db, NIL, NIL);
    expect(r).toEqual({ ok: false, status: 404, error: "not_found", message: "해당 저자가 없습니다" });
  });

  it("대상 술어 밖은 404 — user 행 · 다른 저자의 행 · 이미 되돌린 행(reverted_by_id ≠ null)", async () => {
    const db = await createTestDb();
    const a = await seedNormalized(db);
    const [other] = await db.insert(authors).values({ name: "O", slug: "o" }).returning();
    const userRow = await rev(db, a.id, { action: "correct", actor: "user", before: snap({ name: "x" }), at: at(3) });
    const otherRow = await rev(db, other.id, { action: "verify", before: snap({ name: "O" }), at: at(3) });
    const revertRow = await rev(db, a.id, { action: "revert", actor: "user", before: null, at: at(4) }); // 자기참조 FK — 실재 행이어야 한다
    const done = await rev(db, a.id, { action: "verify", before: snap({ name: "I. Sutskever" }), at: at(3), revertedById: revertRow.id });
    for (const id of [userRow.id, otherRow.id, done.id]) {
      const r = await revertIdentityRevision(db, a.id, id);
      expect(r.ok).toBe(false);
      expect((r as { ok: false; status: number }).status).toBe(404);
    }
    expect((await authorRow(db, a.id)).name).toBe("Ilya Sutskever"); // 무쓰기
  });

  it("🔴 최신 미되돌림 llm 행이 뒤에 있으면 409 — 옛 행만 되감으면 원장이 현실과 갈라진다(무쓰기)", async () => {
    const db = await createTestDb();
    const a = await seedCorrected(db);
    // verify(before A) → correct(A→B, 이후 주간 수확이 B의 지표를 채움). 사용자가 1행(verify)을 되돌리려 한다.
    const verifyRow = await rev(db, a.id, { action: "verify", before: snap({ s2AuthorId: "39589154", name: "N. Goyal" }), at: at(3) });
    const correctRow = await rev(db, a.id, { action: "correct", before: snap({ s2AuthorId: "39589154", s2IdAliases: [], name: "Naman Goyal" }), at: at(4) });

    const r = await revertIdentityRevision(db, a.id, verifyRow.id);
    expect(r).toEqual({ ok: false, status: 409, error: NEWER_ROW_FIRST });
    const row = await authorRow(db, a.id);
    expect(row.s2AuthorId).toBe("777"); // 무쓰기 — 옛 id가 복원되지 않았다
    expect(row.name).toBe("Naman Goyal");
    expect(row.identityVerdict).toBe("corrected");
    expect(row.hIndex).toBe(30);
    expect((await revRow(db, verifyRow.id)).revertedById).toBeNull();
    const all = await db.select().from(authorIdentityRevisions).where(eq(authorIdentityRevisions.authorId, a.id));
    expect(all).toHaveLength(2); // revert 행이 생기지 않았다

    // 최신 행(correct)부터는 통과하고, 그 뒤엔 verify 행도 열린다(스택).
    expect((await revertIdentityRevision(db, a.id, correctRow.id)).ok).toBe(true);
    expect((await revertIdentityRevision(db, a.id, verifyRow.id)).ok).toBe(true);
  });

  it("사람 확정(확인·지정) 뒤의 llm 행은 409 — 사람이 확정한 정체성을 옛 before로 덮지 않는다(무쓰기)", async () => {
    for (const human of [{ action: "verify" as const }, { action: "correct" as const }]) {
      const db = await createTestDb();
      const a = await seedNormalized(db);
      const llmRow = await rev(db, a.id, { action: "verify", before: snap({ s2AuthorId: "1701686", name: "I. Sutskever" }), at: at(3) });
      await rev(db, a.id, { action: human.action, actor: "user", before: snap({ name: "x" }), at: at(4) });
      expect(await revertIdentityRevision(db, a.id, llmRow.id)).toEqual({ ok: false, status: 409, error: HUMAN_AFTER });
      expect((await authorRow(db, a.id)).name).toBe("Ilya Sutskever");
      expect((await revRow(db, llmRow.id)).revertedById).toBeNull();
    }
  });

  it("사람 되돌리기 행(revert)은 사람 확정이 아니다 — 그 앞의 llm 행은 스택대로 열린다", async () => {
    const db = await createTestDb();
    const a = await seedNormalized(db);
    const older = await rev(db, a.id, { action: "verify", before: snap({ s2AuthorId: "1701686", name: "I. Sutskever" }), at: at(3) });
    const newer = await rev(db, a.id, { action: "profile_set", before: snap({ s2AuthorId: "1701686", name: "Ilya Sutskever" }), at: at(4) });
    expect((await revertIdentityRevision(db, a.id, newer.id)).ok).toBe(true);
    expect((await revertIdentityRevision(db, a.id, older.id)).ok).toBe(true);
  });

  it("before 스냅샷이 없는 행은 400 — 복원할 것이 없다", async () => {
    const db = await createTestDb();
    const a = await seedNormalized(db);
    const r0 = await rev(db, a.id, { action: "verify", before: null, at: at(3) });
    const r = await revertIdentityRevision(db, a.id, r0.id);
    expect(r).toEqual({ ok: false, status: 400, error: "복원할 before 스냅샷이 없는 행입니다" });
  });
});

describe("revertIdentityRevision — verify 행(표시명 정규화 되돌리기)", () => {
  it("before 6키만 복원 · verdict·지표·마커 불변 · revert 행 + 원 행 reverted_by_id", async () => {
    const db = await createTestDb();
    const a = await seedNormalized(db);
    const before = snap({ s2AuthorId: "1701686", name: "I. Sutskever", aliases: [], currentAffiliation: null, links: null });
    const after = snap({ s2AuthorId: "1701686", name: "Ilya Sutskever", aliases: ["I. Sutskever"], currentAffiliation: "SSI", links: [{ kind: "homepage", url: "https://ssi.inc", reason: "홈페이지" }] });
    const target = await rev(db, a.id, { action: "verify", before, after, at: at(3) });

    const r = await revertIdentityRevision(db, a.id, target.id);
    expect(r.ok).toBe(true);
    const ok = r as { ok: true; revisionId: string; restored: IdentitySnapshot };
    expect(ok.restored).toEqual(before);

    const row = await authorRow(db, a.id);
    expect(row.name).toBe("I. Sutskever");
    expect(row.aliases).toEqual([]);
    expect(row.currentAffiliation).toBeNull();
    expect(row.links).toBeNull();
    expect(row.s2AuthorId).toBe("1701686");
    expect(row.identityVerdict).toBe("confirmed"); // verify 되돌리기는 verdict를 안 건드린다
    expect(row.identityCheckedAt).toEqual(at(2)); // 마커 유지 — 자동 재교정 루프 차단
    expect(row.hIndex).toBe(74); // 지표는 되돌리기 대상이 아니다(§5.4 ③) — correct만 null

    const revertRow = await revRow(db, ok.revisionId);
    expect(revertRow).toMatchObject({
      authorId: a.id, action: "revert", verdict: null, actor: "user", revertedById: null,
      reason: `사용자 되돌리기 #${target.id}`, before: after, after: before, evidence: null,
    });
    expect((await revRow(db, target.id)).revertedById).toBe(ok.revisionId);
  });

  it("같은 행을 두 번 되돌리면 두 번째는 404(reverted_by_id 술어) — 더블클릭이 원장을 두 번 쓰지 않는다", async () => {
    const db = await createTestDb();
    const a = await seedNormalized(db);
    const target = await rev(db, a.id, { action: "verify", before: snap({ s2AuthorId: "1701686", name: "I. Sutskever" }), at: at(3) });
    expect((await revertIdentityRevision(db, a.id, target.id)).ok).toBe(true);
    const r = await revertIdentityRevision(db, a.id, target.id);
    expect((r as { ok: false; status: number }).status).toBe(404);
    const all = await db.select().from(authorIdentityRevisions).where(eq(authorIdentityRevisions.authorId, a.id));
    expect(all).toHaveLength(2); // 원 행 + revert 1행
  });
});

describe("revertIdentityRevision — correct 행(교정 되돌리기)", () => {
  it("옛 id 복원·alias 대칭·verdict reverted·C 컬럼 null(재수확 예약)·마커 유지", async () => {
    const db = await createTestDb();
    const a = await seedCorrected(db);
    const before = snap({ s2AuthorId: "39589154", s2IdAliases: [], name: "Naman Goyal" });
    const after = snap({ s2AuthorId: "777", s2IdAliases: ["39589154"], name: "Naman Goyal" });
    const target = await rev(db, a.id, { action: "correct", before, after, at: at(3) });

    const r = await revertIdentityRevision(db, a.id, target.id);
    expect(r.ok).toBe(true);
    const row = await authorRow(db, a.id);
    expect(row.s2AuthorId).toBe("39589154");
    expect(row.s2IdAliases).toEqual([]); // 대칭: 현 id(777)는 alias에 들어가지 않는다
    expect(row.identityVerdict).toBe("reverted");
    expect(row.identityCheckedAt).toEqual(at(2));
    expect(row.hIndex).toBeNull();
    expect(row.paperCount).toBeNull();
    expect(row.citationCount).toBeNull();
    expect(row.authorFetchedAt).toBeNull();
    expect(row.s2Affiliations).toEqual([]);
    expect(row.s2Homepage).toBeNull();
    expect(row.profileSnapshot).toBeNull();
    expect(row.profileSnapshotAtRefresh).toBeNull();
  });

  it("옛 id를 다른 행이 점유했으면 409 — 무쓰기(행 병합 상황 §5.2)", async () => {
    const db = await createTestDb();
    const a = await seedCorrected(db);
    await db.insert(authors).values({ name: "Taken", slug: "taken", s2AuthorId: "39589154" });
    // (a의 s2IdAliases에 39589154가 있어도 unique는 s2_author_id 컬럼만 본다 — 시드 가능)
    const target = await rev(db, a.id, { action: "correct", before: snap({ s2AuthorId: "39589154", name: "Naman Goyal" }), at: at(3) });
    const r = await revertIdentityRevision(db, a.id, target.id);
    expect((r as { ok: false; status: number }).status).toBe(409);
    const row = await authorRow(db, a.id);
    expect(row.s2AuthorId).toBe("777");
    expect(row.hIndex).toBe(30);
    expect((await revRow(db, target.id)).revertedById).toBeNull();
  });
});

describe("revertIdentityRevision — profile_set 행(links 되돌리기)", () => {
  it("links before(null)로 복원 · 다른 키는 before 값 · verdict·지표 불변", async () => {
    const db = await createTestDb();
    const a = await seedNormalized(db);
    const before = snap({ s2AuthorId: "1701686", name: "Ilya Sutskever", aliases: ["I. Sutskever"], currentAffiliation: "SSI", links: null });
    const target = await rev(db, a.id, { action: "profile_set", before, at: at(3) });
    expect((await revertIdentityRevision(db, a.id, target.id)).ok).toBe(true);
    const row = await authorRow(db, a.id);
    expect(row.links).toBeNull();
    expect(row.currentAffiliation).toBe("SSI");
    expect(row.identityVerdict).toBe("confirmed");
    expect(row.hIndex).toBe(74);
  });
});
