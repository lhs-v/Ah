/**
 * 인박스 저자 "지금 소속" 카드의 세 행동(저자 스펙 §16.4) — 실 네트워크 0(가짜 fetchPage · 라우트는 global fetch 스텁).
 *   출처 넣기    POST /api/authors/[id]/affiliation {action:"source"} — 페이지에서 문장을 확인한 뒤에만 user 관찰 + 사람 원장 행 · 못 찾으면 422 무쓰기
 *   모름으로 두기 {action:"unknown"} — 관찰 없음 · awaiting 행에 closed · 되돌리기 {undo:true}
 *   다시 찾기    갱신 요청(refresh API) — 요청이 서 있는 동안 검증기 차례(사람 차례 술어 밖) → 그 회차가 출처를 확인하면 끝
 * 사람 차례 술어(AFFILIATION_AWAITING_USER)가 인박스 수·카드의 한 벌이라 각 행동 뒤 그 술어로 본다.
 */
import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { asc, eq } from "drizzle-orm";
import { authorIdentityRevisions, authors } from "@/db/schema";
import type { Db } from "@/db/client";
import { leaveAffiliationUnknown, recordAffiliationSource } from "@/app/api/authors/[id]/affiliation/logic";
import { requestProfileRefresh } from "@/app/api/authors/[id]/refresh/logic";
import { applyAuthorVerdict } from "@/verify/author/apply";
import { selectAuthorTargets } from "@/verify/author/select";
import { AFFILIATION_AWAITING_USER } from "@/verify/author/affiliation-review";
import type { FetchPage } from "@/verify/author/affiliation-source";
import { dateOf, loadAuthorObservations, observeAuthorAffiliation } from "@/institutions/relations";
import { htmlToText } from "@/verify/http-check";
import { seedAuthor, snapshotOf } from "../verify/author-fixture";
import { seedAlias, seedInstitution } from "../institutions/fixture";
import type { TestDb } from "../helpers/db";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));
import * as route from "@/app/api/authors/[id]/affiliation/route";

const NOW = new Date("2026-11-16T09:00:00Z");
const PAGE_URL = "https://noamshazeer.com/";
const PAGE = "<html><body><h1>Noam Shazeer</h1><p>In 2024 I returned to Google, where I co-lead Gemini.</p></body></html>";
const fake = (pages: Record<string, string>): FetchPage => async (url) =>
  url in pages ? { ok: true, url, text: htmlToText(pages[url]) } : { ok: false, reason: "페이지를 열지 못함(HTTP 404)" };

let n = 0;
/** 실제 흐름으로 만든 사람 차례 — 출처 없이 적힌 "OpenAI"(11-16 이전 검증기) → 갱신 회차가 제안한 페이지에 그 문장이 없어 거두고 awaiting. */
async function awaitingAuthor(db: TestDb) {
  const slug = `noam-${++n}`;
  const a = await seedAuthor(db, slug, { over: {
    identityCheckedAt: new Date("2026-09-01T00:00:00Z"), identityVerdict: "confirmed",
    profileRefreshRequestedAt: new Date("2026-11-16T00:00:00Z"), profileSnapshot: snapshotOf(),
  } });
  await observeAuthorAffiliation(db, { authorId: a.id, raw: "OpenAI", validFrom: "2026-10-05", source: "author_verify", evidence: { revisionId: "old", reason: "겹침 3/3" } });
  const target = (await selectAuthorTargets(db, 50)).verify.find((t) => t.slug === slug)!;
  const r = await applyAuthorVerdict(db, target, {
    mode: "refresh", sections: { definition: "no_change", usage: "no_change" }, changes: [], links: null,
    currentAffiliation: { name: "Google", url: PAGE_URL, quote: "I rejoined Google in 2024 as co-lead of Gemini", asOf: "2024" },
  }, { httpCheck: async () => true, s2AuthorExists: async () => true, fetchPage: fake({ [PAGE_URL]: PAGE }) });
  expect(r.affiliation).toBe("awaiting"); // 전제 — 인용이 페이지와 다르다(창 안 낱말도 모자라다)
  return a;
}
const awaitingIds = async (db: Db) => (await db.select({ id: authors.id }).from(authors).where(AFFILIATION_AWAITING_USER)).map((r) => r.id);
const ledger = async (db: TestDb, id: string) =>
  db.select().from(authorIdentityRevisions).where(eq(authorIdentityRevisions.authorId, id)).orderBy(asc(authorIdentityRevisions.createdAt));
const cache = async (db: TestDb, id: string) => (await db.select({ v: authors.currentAffiliation }).from(authors).where(eq(authors.id, id)))[0].v;

let db: TestDb;
beforeEach(async () => { db = await dbPromise; });
afterEach(() => vi.unstubAllGlobals());

describe("출처 넣기 — 페이지에서 문장을 확인한 뒤에만 적는다", () => {
  it("🔴 통과: user 관찰(근거 url·quote·asOf·fetchedAt · 제안과 같은 페이지면 그 날짜) · 캐시 · 사람 원장 행(sourced by user) · 사람 차례에서 빠진다", async () => {
    const a = await awaitingAuthor(db);
    expect(await awaitingIds(db)).toContain(a.id);
    expect(await cache(db, a.id)).toBeNull(); // 출처 없던 OpenAI는 거둬졌다
    const r = await recordAffiliationSource(db, a.id, { name: "Google", url: PAGE_URL, quote: "In 2024 I returned to Google" }, { fetchPage: fake({ [PAGE_URL]: PAGE }) }, () => NOW);
    expect(r).toMatchObject({ ok: true, currentAffiliation: "Google" });
    const [obs] = await loadAuthorObservations(db, [a.id]);
    expect(obs).toMatchObject({
      raw: "Google", source: "user", validFrom: "2024-01-01",
      evidence: { url: PAGE_URL, quote: "In 2024 I returned to Google", asOf: "2024", fetchedAt: NOW.toISOString(), match: "exact", by: "inbox" },
    });
    const L = await ledger(db, a.id);
    expect(L.at(-1)).toMatchObject({
      action: "profile_set", actor: "user", reason: "사람이 출처로 확인한 지금 소속",
      before: { currentAffiliation: null }, after: { currentAffiliation: "Google" },
      evidence: { affiliationCheck: { state: "sourced", by: "user", name: "Google", url: PAGE_URL } },
    });
    expect(L.at(-1)!.id).toBe(r.ok ? r.revisionId : "");
    expect(await awaitingIds(db)).not.toContain(a.id);
  });

  it("다른 페이지를 넣으면 날짜를 잇지 않는다(valid_from = 오늘)", async () => {
    const a = await awaitingAuthor(db);
    const other = "https://research.google/people/noam/";
    const r = await recordAffiliationSource(db, a.id, { name: "Google", url: other, quote: "Noam Shazeer, Google" }, { fetchPage: fake({ [other]: "<p>Noam Shazeer, Google</p>" }) }, () => NOW);
    expect(r.ok).toBe(true);
    expect((await loadAuthorObservations(db, [a.id]))[0]).toMatchObject({ validFrom: dateOf(NOW), evidence: { asOf: null } });
  });

  it("🔴 페이지에 그 문장이 없으면 422(그 까닭) · 아무것도 쓰지 않는다 — 카드는 그대로 사람 차례", async () => {
    const a = await awaitingAuthor(db);
    const before = (await ledger(db, a.id)).length;
    const r = await recordAffiliationSource(db, a.id, { name: "Google", url: PAGE_URL, quote: "Google appointed him chief scientist of robotics" }, { fetchPage: fake({ [PAGE_URL]: PAGE }) }, () => NOW);
    expect(r).toEqual({ ok: false, status: 422, error: "확인하지 못했습니다 — 페이지에서 그 문장을 찾지 못함" });
    expect(await loadAuthorObservations(db, [a.id])).toEqual([]);
    expect(await ledger(db, a.id)).toHaveLength(before);
    expect(await awaitingIds(db)).toContain(a.id);
    const r2 = await recordAffiliationSource(db, a.id, { name: "Google", url: PAGE_URL, quote: "In 2024 I returned to Google" }, { fetchPage: fake({}) }, () => NOW);
    expect(r2).toEqual({ ok: false, status: 422, error: "확인하지 못했습니다 — 페이지를 열지 못함(HTTP 404)" });
  });

  it("입력 칸 — 어느 칸이 틀렸는지 사람 말로 400 · 경로 id 404 — 페이지를 받지 않는다", async () => {
    const a = await awaitingAuthor(db);
    const seen: string[] = [];
    const spy: FetchPage = async (u) => (seen.push(u), { ok: false, reason: "x" });
    const bad = async (body: Record<string, unknown>) => recordAffiliationSource(db, a.id, body, { fetchPage: spy }, () => NOW);
    expect(await bad({ url: PAGE_URL, quote: "at Google" })).toMatchObject({ status: 400, error: "소속 이름을 적어 주세요" });
    expect(await bad({ name: "Google", url: "http://noamshazeer.com/", quote: "at Google" })).toMatchObject({ status: 400, error: expect.stringContaining("https://") });
    expect(await bad({ name: "Google", url: "https://www.semanticscholar.org/author/1", quote: "at Google" })).toMatchObject({ status: 400, error: expect.stringContaining("S2 프로필은 출처가 아닙니다") });
    expect(await bad({ name: "Google", url: PAGE_URL, quote: "" })).toMatchObject({ status: 400, error: "그 페이지의 문장을 적어 주세요" });
    expect(await bad({ name: "Google", url: PAGE_URL, quote: "I work at a search company" })).toMatchObject({ status: 400, error: "문장 안에 소속 이름이 들어 있어야 합니다" });
    expect(await bad({ name: "Google", url: PAGE_URL, quote: "at Google" })).toMatchObject({ status: 400, error: expect.stringContaining("소속 이름만으로는") });
    expect(seen).toEqual([]);
    expect(await recordAffiliationSource(db, "not-a-uuid", {}, { fetchPage: spy })).toEqual({ ok: false, status: 404, error: "not_found" });
    expect(await recordAffiliationSource(db, "123e4567-e89b-12d3-a456-426614174000", {}, { fetchPage: spy })).toMatchObject({ status: 404, error: "not_found" });
  });
});

describe("출처 넣기 — 그 기관의 다른 이름(2026-11-24 — 검증기와 같은 규칙)", () => {
  it("🔴 문장이 기관 표기 원장의 다른 이름(SSI)을 쓰면 받는다 — 규칙도 페이지 확인도 · 다른 이름이 없던 기관은 그대로 400", async () => {
    const a = await awaitingAuthor(db);
    const url = "https://ssi.example/updates";
    const pages = { [url]: "<p>As of July 2025, I will be CEO of SSI. — Ilya</p>" };
    const body = { name: "Safe Superintelligence Inc.", url, quote: "As of July 2025, I will be CEO of SSI." };
    expect(await recordAffiliationSource(db, a.id, body, { fetchPage: fake(pages) }, () => NOW))
      .toMatchObject({ ok: false, status: 400, error: "문장 안에 소속 이름이 들어 있어야 합니다" });
    const inst = await seedInstitution(db, "safe-superintelligence-inc", { name: "Safe Superintelligence Inc." });
    await seedAlias(db, "SSI", inst);
    const r = await recordAffiliationSource(db, a.id, body, { fetchPage: fake(pages) }, () => NOW);
    expect(r).toMatchObject({ ok: true, currentAffiliation: "Safe Superintelligence Inc." });
    expect(await awaitingIds(db)).not.toContain(a.id);
  });
});

describe("모름으로 두기 — 관찰 없음 · awaiting 행에 closed · 되돌리기", () => {
  it("🔴 닫으면 사람 차례에서 빠지고(새 원장 행·관찰 없음) · 두 번째는 409 · 되돌리면 다시 사람 차례 · 되돌리기 두 번째는 409", async () => {
    const a = await awaitingAuthor(db);
    const rows = (await ledger(db, a.id)).length;
    const r = await leaveAffiliationUnknown(db, a.id, {}, () => NOW);
    expect(r.ok).toBe(true);
    expect(await awaitingIds(db)).not.toContain(a.id);
    const L = await ledger(db, a.id);
    expect(L).toHaveLength(rows); // 사람 행을 새로 쓰지 않는다(정체성 되돌리기를 막지 않게)
    expect(L.at(-1)!.evidence).toMatchObject({ affiliationCheck: { state: "awaiting", closed: { by: "user", choice: "unknown", at: NOW.toISOString() } } });
    expect(await loadAuthorObservations(db, [a.id])).toEqual([]);
    expect(await cache(db, a.id)).toBeNull();
    expect(await leaveAffiliationUnknown(db, a.id)).toMatchObject({ ok: false, status: 409 });

    expect((await leaveAffiliationUnknown(db, a.id, { undo: true })).ok).toBe(true);
    expect(await awaitingIds(db)).toContain(a.id);
    expect((await ledger(db, a.id)).at(-1)!.evidence).not.toHaveProperty("affiliationCheck.closed");
    expect(await leaveAffiliationUnknown(db, a.id, { undo: true })).toMatchObject({ ok: false, status: 409 });
  });

  it("사람 차례가 아니면 409(이미 처리했거나 다시 찾는 중)", async () => {
    const plain = await seedAuthor(db, `plain-${++n}`, { over: { identityCheckedAt: new Date(), identityVerdict: "confirmed" } });
    expect(await leaveAffiliationUnknown(db, plain.id)).toMatchObject({ ok: false, status: 409, error: "확인을 기다리는 소속이 없습니다(이미 처리했거나 다시 찾는 중)" });
  });
});

describe("다시 찾기 — 갱신 요청 → 검증기 차례 → 그 회차가 끝낸다", () => {
  it("🔴 요청이 서 있는 동안 사람 차례 밖 · 그 회차가 출처를 확인하면 sourced(카드 끝) · 시도 상한이면 다시 사람 차례", async () => {
    const a = await awaitingAuthor(db);
    const req = await requestProfileRefresh(db, a.id);
    expect(req.ok).toBe(true);
    expect(await awaitingIds(db)).not.toContain(a.id);

    // 검증기가 세 번 못 읽으면(시도 상한) 검증기가 더 집지 않는다 — 다시 사람 차례
    await db.update(authors).set({ verifyAttempts: 3 }).where(eq(authors.id, a.id));
    expect(await awaitingIds(db)).toContain(a.id);
    await db.update(authors).set({ verifyAttempts: 0 }).where(eq(authors.id, a.id));

    const target = (await selectAuthorTargets(db, 50)).verify.find((t) => t.authorId === a.id)!;
    const r = await applyAuthorVerdict(db, target, {
      mode: "refresh", sections: { definition: "no_change", usage: "no_change" }, changes: [], links: null,
      currentAffiliation: { name: "Google", url: PAGE_URL, quote: "In 2024 I returned to Google", asOf: "2024" },
    }, { httpCheck: async () => true, s2AuthorExists: async () => true, fetchPage: fake({ [PAGE_URL]: PAGE }) });
    expect(r.affiliation).toBe("sourced");
    expect(await cache(db, a.id)).toBe("Google");
    expect(await awaitingIds(db)).not.toContain(a.id);
  });
});

describe("POST /api/authors/[id]/affiliation 분기(라우트 — global fetch 스텁)", () => {
  const post = (body: unknown) => new Request("http://localhost/api/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

  it("source → 페이지 확인 뒤 200 · unknown → 200 · 그 밖 → 400 · 형식 오류 id → 404", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(PAGE, { status: 200, headers: { "content-type": "text/html" } })));
    const a = await awaitingAuthor(db);
    const ok = await route.POST(post({ action: "source", name: "Google", url: PAGE_URL, quote: "In 2024 I returned to Google" }), ctx(a.id));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true, currentAffiliation: "Google" });

    const b = await awaitingAuthor(db);
    const un = await route.POST(post({ action: "unknown" }), ctx(b.id));
    expect([un.status, (await un.json()).ok]).toEqual([200, true]);
    expect((await route.POST(post({ action: "unknown", undo: true }), ctx(b.id))).status).toBe(200);

    const bad = await route.POST(post({ action: "nope" }), ctx(b.id));
    expect([bad.status, await bad.json()]).toEqual([400, { error: "action은 source·unknown만 허용됩니다" }]);
    const gate = await route.POST(post({ action: "unknown" }), ctx("not-a-uuid"));
    expect([gate.status, await gate.json()]).toEqual([404, { error: "not_found" }]);
  });
});
