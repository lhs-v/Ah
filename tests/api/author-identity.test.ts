/**
 * POST /api/authors/[id]/identity { action: 'setS2', s2AuthorId } — 수동 S2 id 지정(저자 스펙 §5.3).
 * 사전 확인 (i) deps.s2AuthorExists(스텁 — 실 네트워크 금지) · (ii) 다른 행의 s2_author_id·s2_id_aliases
 * 미점유. 통과 시 s2 id 교체·옛 id를 s2_id_aliases에 승계(§8.3 재수확 생존)·identity_verdict confirmed·
 * C 컬럼(지표 4·s2 층·스냅샷 2)은 null로만·원장 correct 행(actor user) — 한 트랜잭션.
 */
import { describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, authorIdentityRevisions, jobPolicy } from "@/db/schema";
import { pauseProvider } from "@/jobs/policy";
import { USER_CONFIRM_REASON, confirmAuthorIdentity, setAuthorS2Id } from "@/app/api/authors/[id]/identity/logic";
import { PROVIDER_PAUSED_WARNING } from "@/app/api/authors/[id]/author-identity";

const NIL = "00000000-0000-0000-0000-000000000000";
const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);
const exists = (ok: boolean) => ({ s2AuthorExists: vi.fn(async () => ok) });

/** 남의 지표·스냅샷이 실린 저자 — 교정이 이 값들을 null로 만드는지 보는 시드. */
async function seedAuthor(db: TestDb, opts: { checked?: boolean; s2?: string | null; aliasIds?: string[] } = {}) {
  const [a] = await db.insert(authors).values({
    name: "Naman Goyal", slug: "naman-goyal",
    s2AuthorId: opts.s2 === undefined ? "39589154" : opts.s2,
    s2IdAliases: opts.aliasIds ?? [],
    hIndex: 2, paperCount: 10, citationCount: 40, authorFetchedAt: at(1),
    s2Affiliations: ["Somewhere"], s2Homepage: "https://x.example",
    profileSnapshot: { fetchedAt: at(1).toISOString(), hIndex: 2, paperCount: 10, citationCount: 40, truncated: false, topCited: [], recent: [] },
    profileSnapshotAtRefresh: null,
    identityCheckedAt: opts.checked === false ? null : at(2),
    identityVerdict: opts.checked === false ? null : "ambiguous",
    verifyAttempts: 3,
  }).returning();
  return a;
}

async function authorRow(db: TestDb, id: string) {
  const [row] = await db.select().from(authors).where(eq(authors.id, id));
  return row;
}

async function ledger(db: TestDb, authorId: string) {
  return db.select().from(authorIdentityRevisions).where(eq(authorIdentityRevisions.authorId, authorId));
}

/** 잡 verify.author의 정책 행 — 수동 요청 표지(manual_requested_at)가 사는 곳(author-refresh.test.ts와 같은 조회). */
async function manualRow(db: TestDb) {
  const [row] = await db.select().from(jobPolicy).where(eq(jobPolicy.jobId, "verify.author"));
  return row;
}

describe("setAuthorS2Id — 형식·존재 검증", () => {
  it("authorId(경로) uuid 아님 404 not_found · s2AuthorId(본문) 숫자 문자열 아님 400 — S2 호출 전에 끊는다", async () => {
    const db = await createTestDb();
    const deps = exists(true);
    expect(await setAuthorS2Id(db, "x", "123", deps)).toEqual({ ok: false, status: 404, error: "not_found" }); // 경로 id 형식 오류 = 404(감사 A74)
    const r = await setAuthorS2Id(db, NIL, "abc", deps);
    expect(r).toEqual({ ok: false, status: 400, error: "s2AuthorId는 숫자 문자열이어야 합니다" });
    expect((await setAuthorS2Id(db, NIL, 123, deps)).ok).toBe(false);
    expect(deps.s2AuthorExists).not.toHaveBeenCalled();
  });

  it("없는 저자 404", async () => {
    const db = await createTestDb();
    const r = await setAuthorS2Id(db, NIL, "123", exists(true));
    expect(r).toEqual({ ok: false, status: 404, error: "not_found", message: "해당 저자가 없습니다" });
  });

  it("현재 id와 같으면 400 — 원장에 무의미한 correct 행을 남기지 않는다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    const r = await setAuthorS2Id(db, a.id, "39589154", exists(true));
    expect(r).toEqual({ ok: false, status: 400, error: "이미 같은 S2 id입니다" });
    expect(await ledger(db, a.id)).toHaveLength(0);
  });
});

describe("setAuthorS2Id — 사전 확인 (i)(ii)", () => {
  it("(i) S2에 없는 id → 400 · 아무것도 쓰지 않는다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    const deps = exists(false);
    const r = await setAuthorS2Id(db, a.id, "999", deps);
    expect(r).toEqual({ ok: false, status: 400, error: "S2에 없는 저자 id입니다: 999" });
    expect(deps.s2AuthorExists).toHaveBeenCalledWith("999");
    const row = await authorRow(db, a.id);
    expect(row.s2AuthorId).toBe("39589154");
    expect(row.hIndex).toBe(2); // C 컬럼도 무사
    expect(await ledger(db, a.id)).toHaveLength(0);
  });

  it("(ii) 다른 행의 s2_author_id가 점유 → 409(행 병합 상황 — 이 사이클 밖 §5.2)", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    await db.insert(authors).values({ name: "Other", slug: "other", s2AuthorId: "777" });
    const r = await setAuthorS2Id(db, a.id, "777", exists(true));
    expect(r.ok).toBe(false);
    expect((r as { ok: false; status: number }).status).toBe(409);
    expect((await authorRow(db, a.id)).s2AuthorId).toBe("39589154");
    expect(await ledger(db, a.id)).toHaveLength(0);
  });

  it("(ii) 다른 행의 s2_id_aliases가 점유 → 409(옛 id도 점유다 — 재수확 생존 조회가 alias를 보므로)", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    await db.insert(authors).values({ name: "Other", slug: "other", s2AuthorId: "1", s2IdAliases: ["777"] });
    const r = await setAuthorS2Id(db, a.id, "777", exists(true));
    expect((r as { ok: false; status: number }).status).toBe(409);
  });
});

describe("setAuthorS2Id — 정상 경로(한 트랜잭션)", () => {
  it("id 교체·옛 id 승계·verdict confirmed·attempts 0·C 컬럼 null·원장 correct(actor user) before/after", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    const r = await setAuthorS2Id(db, a.id, "777", exists(true));
    expect(r.ok).toBe(true);
    const ok = r as { ok: true; s2AuthorId: string; revisionId: string };
    expect(ok.s2AuthorId).toBe("777");

    const row = await authorRow(db, a.id);
    expect(row.s2AuthorId).toBe("777");
    expect(row.s2IdAliases).toEqual(["39589154"]); // §8.3 — 주간 재수확이 옛 id로 와도 같은 행
    expect(row.identityVerdict).toBe("confirmed");
    expect(row.identityCheckedAt).toEqual(at(2)); // 이미 선 마커는 유지
    expect(row.verifyAttempts).toBe(0);
    // C 컬럼은 null로만(남의 수치·논문 목록을 남기지 않는다 — 다음 주간 수확이 author_fetched_at IS NULL로 채운다)
    expect(row.hIndex).toBeNull();
    expect(row.paperCount).toBeNull();
    expect(row.citationCount).toBeNull();
    expect(row.authorFetchedAt).toBeNull();
    expect(row.s2Affiliations).toEqual([]);
    expect(row.s2Homepage).toBeNull();
    expect(row.profileSnapshot).toBeNull();
    expect(row.profileSnapshotAtRefresh).toBeNull();

    const rows = await ledger(db, a.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(ok.revisionId);
    expect(rows[0]).toMatchObject({
      action: "correct", verdict: "confirmed", actor: "user", revertedById: null,
      before: { s2AuthorId: "39589154", s2IdAliases: [], name: "Naman Goyal", aliases: [], currentAffiliation: null, links: null },
      after: { s2AuthorId: "777", s2IdAliases: ["39589154"], name: "Naman Goyal", aliases: [], currentAffiliation: null, links: null },
    });
    expect(rows[0].evidence).toEqual({ candidate: "777", source: "user" });
  });

  it("최초 검증 전(identity_checked_at null)에 사람이 정하면 마커를 세운다 — 러너 initial이 사람 판정을 덮지 못하고 갱신 버튼이 열린다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, { checked: false });
    await setAuthorS2Id(db, a.id, "777", exists(true));
    const row = await authorRow(db, a.id);
    expect(row.identityCheckedAt).toBeInstanceOf(Date);
    expect(row.identityVerdict).toBe("confirmed");
  });

  it("후보가 자기 s2_id_aliases에 있으면(되돌리기 뒤 재지정) alias에서 빠진다 — 현 id는 alias가 아니다(대칭)", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, { s2: "1", aliasIds: ["777", "5"] });
    await setAuthorS2Id(db, a.id, "777", exists(true));
    const row = await authorRow(db, a.id);
    expect(row.s2AuthorId).toBe("777");
    expect(row.s2IdAliases).toEqual(["5", "1"]);
  });

  it("s2_author_id가 null이던 행(S2 미매칭 잔존)도 지정할 수 있다 — 승계할 옛 id가 없으니 aliases는 그대로", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, { s2: null });
    const r = await setAuthorS2Id(db, a.id, "777", exists(true));
    expect(r.ok).toBe(true);
    const row = await authorRow(db, a.id);
    expect(row.s2AuthorId).toBe("777");
    expect(row.s2IdAliases).toEqual([]);
  });
});

// { action: "confirm" } — 모호 판정 저자의 지금 S2 프로필이 맞다(2026-10-04 인박스 스펙 §2 author 1번 행동).
describe("confirmAuthorIdentity", () => {
  it("확정: verdict confirmed · checked 유지 · attempts 0 · 갱신 요청 칸 now · s2 id·지표·스냅샷 무변 · 원장 verify(user·confirmed) 1행", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    const before = Date.now();
    const r = await confirmAuthorIdentity(db, a.id);
    expect(r.ok).toBe(true);

    const row = await authorRow(db, a.id);
    expect(row.identityVerdict).toBe("confirmed");
    expect(row.identityCheckedAt).toEqual(at(2));
    expect(row.verifyAttempts).toBe(0);
    expect(row.profileRefreshRequestedAt).toBeInstanceOf(Date);
    expect(row.profileRefreshRequestedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(row.s2AuthorId).toBe("39589154");
    expect(row.hIndex).toBe(2);
    expect(row.profileSnapshot).not.toBeNull();

    const rows = await ledger(db, a.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe((r as { ok: true; revisionId: string }).revisionId);
    expect(rows[0]).toMatchObject({ action: "verify", verdict: "confirmed", actor: "user", reason: USER_CONFIRM_REASON, revertedById: null });
    expect(rows[0].before).toEqual(rows[0].after);
    expect(rows[0].evidence).toEqual({ s2AuthorId: "39589154", source: "user" });
  });

  it("확정 직후 검증기를 깨운다 — 갱신 버튼과 같은 잡 수동 요청(verify.author)이 같은 트랜잭션에 선다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    expect(await manualRow(db)).toBeUndefined(); // 요청 전엔 정책 행이 없다(upsert로 생긴다)
    const r = await confirmAuthorIdentity(db, a.id);
    expect(r).toMatchObject({ ok: true });
    expect("warning" in r).toBe(false); // 공급자가 살아 있으면 경고 키 자체가 없다(runNowResponse)
    expect((await manualRow(db)).manualRequestedAt).toBeInstanceOf(Date);
  });

  it("받을 공급자가 없으면 warning — 확정·요청은 그대로 선다(재개되면 돈다)", async () => {
    const db = await createTestDb();
    const until = new Date(Date.now() + 3_600_000);
    await pauseProvider(db, "claude", until);
    await pauseProvider(db, "codex", until);
    const a = await seedAuthor(db);
    expect(await confirmAuthorIdentity(db, a.id)).toMatchObject({ ok: true, warning: PROVIDER_PAUSED_WARNING });
    expect((await authorRow(db, a.id)).identityVerdict).toBe("confirmed");
    expect((await manualRow(db)).manualRequestedAt).toBeInstanceOf(Date);
  });

  it("가드: ambiguous가 아니면 409 · S2 id가 없으면 400 — 둘 다 무쓰기", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    await confirmAuthorIdentity(db, a.id); // 이제 confirmed
    const again = await confirmAuthorIdentity(db, a.id);
    expect(again).toMatchObject({ ok: false, status: 409 });
    expect(await ledger(db, a.id)).toHaveLength(1);

    const db2 = await createTestDb();
    const b = await seedAuthor(db2, { s2: null });
    expect(await confirmAuthorIdentity(db2, b.id)).toMatchObject({ ok: false, status: 400 });
    expect((await authorRow(db2, b.id)).identityVerdict).toBe("ambiguous");
    expect(await ledger(db2, b.id)).toHaveLength(0);
    expect(await manualRow(db2)).toBeUndefined(); // 거절은 검증기도 깨우지 않는다
  });

  it("경로 id 형식 오류·없는 저자 404", async () => {
    const db = await createTestDb();
    expect(await confirmAuthorIdentity(db, "x")).toEqual({ ok: false, status: 404, error: "not_found" });
    expect(await confirmAuthorIdentity(db, NIL)).toMatchObject({ ok: false, status: 404, error: "not_found" });
  });
});
