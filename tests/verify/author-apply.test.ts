// 저자 검증기 인입(스펙 §4.5·§5.1) — 한 트랜잭션·첫 문장 전이 가드·사전 확인 3종·강등·null 초기화·원장 행.
import { describe, it, expect, beforeEach } from "vitest";
import { asc, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authorIdentityRevisions, authors, entityRevisions, entitySections } from "@/db/schema";
import { selectAuthorTargets, type AuthorTarget } from "@/verify/author/select";
import type { AuthorVerdict } from "@/verify/author/parse";
import { AFFILIATION_ONLY_REASON, applyAuthorVerdict, noteAuthorAttempt, surnameMatches, type AuthorApplyDeps } from "@/verify/author/apply";
import { AUTHOR_PROFILE_VERSION } from "@/verify/author/prompt";
import { dateOf, loadAuthorObservations, observeAuthorAffiliation, revertAuthorAffiliation } from "@/institutions/relations";
import { htmlToText } from "@/verify/http-check";
import { AFFILIATION_PROBLEM_REASON, NO_SOURCED_AFFILIATION, QUOTE_NOT_ON_PAGE, type FetchPage } from "@/verify/author/affiliation-source";
import { seedAlias, seedInstitution } from "../institutions/fixture";
import { AFFILIATION_AWAITING_USER } from "@/verify/author/affiliation-review";
import { seedAuthor, snapshotHitting, snapshotOf } from "./author-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const t = (iso: string) => new Date(iso);
const httpOk = async () => true;
const exists = async () => true;
/** 현 소속 출처 — 가짜 사이트(실 네트워크 0). 주소 → HTML, 없는 주소는 404. */
const UNI_X = { name: "Uni X", url: "https://unix.example.org/people", quote: "Professor of Computer Science, Uni X", asOf: null };
const SITE: Record<string, string> = {
  "https://unix.example.org/people": "<html><body><h1>People</h1><p>Jane Roe &mdash; Professor of Computer Science,\n Uni X</p></body></html>",
  "https://b.example.org/": "<html><head><title>B</title></head><body><p>Now a research scientist at B (since 2024).</p></body></html>",
};
const fakeFetch = (pages: Record<string, string> = SITE, seen: string[] = []): FetchPage => async (url) => {
  seen.push(url);
  return url in pages ? { ok: true, url, text: htmlToText(pages[url]) } : { ok: false, reason: "페이지를 열지 못함(HTTP 404)" };
};
const deps = (over: Partial<AuthorApplyDeps> = {}): AuthorApplyDeps => ({ httpCheck: httpOk, s2AuthorExists: exists, fetchPage: fakeFetch(), ...over });
async function targetOf(slug: string): Promise<AuthorTarget> {
  const f = (await selectAuthorTargets(db, 50)).verify.find((x) => x.slug === slug);
  if (!f) throw new Error(`선별에 대상 없음: ${slug}`);
  return f;
}
const initial = (over: Partial<Extract<AuthorVerdict, { mode: "initial" }>> = {}): AuthorVerdict => ({
  mode: "initial",
  identity: { verdict: "confirmed", s2AuthorId: null, reason: "겹침 3/3", evidence: ["e1"] },
  canonicalName: null, aliases: [], currentAffiliation: UNI_X,
  sections: { definition: { text: "누구인가 본문", reason: "첫 프로필" } },
  links: [{ kind: "homepage", url: "https://alive.org", reason: "서재 논문 소속과 대응" }],
  ...over,
});
const refresh = (over: Partial<Extract<AuthorVerdict, { mode: "refresh" }>> = {}): AuthorVerdict => ({
  mode: "refresh", sections: { definition: "no_change" }, changes: [], currentAffiliation: null, links: null, ...over,
});
const row = async (id: string) => (await db.select().from(authors).where(eq(authors.id, id)))[0];
const ledger = async (id: string) => db.select().from(authorIdentityRevisions).where(eq(authorIdentityRevisions.authorId, id)).orderBy(asc(authorIdentityRevisions.createdAt));
const revisions = async (id: string) => db.select().from(entityRevisions).where(eq(entityRevisions.entityId, id)).orderBy(asc(entityRevisions.sectionKey));

describe("전이 가드(§4.5·§11 (4)) — 사람 우선", () => {
  it("initial: 선별 뒤 identity_checked_at이 먼저 서면 failed·authors·원장·절 전부 무쓰기 · HTTP 실측은 그 전에 끝난다", async () => {
    const a = await seedAuthor(db, "raced", { over: { profileSnapshot: snapshotHitting("raced", 3) } });
    const target = await targetOf("raced");
    await db.update(authors).set({ identityCheckedAt: t("2026-09-06T00:00:00Z") }).where(eq(authors.id, a.id)); // 되돌리기/재검증과 경쟁
    const measured: string[] = [];
    const r = await applyAuthorVerdict(db, target, initial(), deps({ httpCheck: async (u) => (measured.push(u), true) }));
    expect(r.outcome).toBe("failed");
    expect(r.failReason).toContain("사람 우선");
    expect(measured).toEqual(["https://alive.org"]); // 실측은 트랜잭션 앞(가드보다 앞)
    const x = await row(a.id);
    expect(x.identityVerdict).toBeNull(); expect(x.links).toBeNull(); expect(x.currentAffiliation).toBeNull();
    expect(await ledger(a.id)).toEqual([]);
    expect(await revisions(a.id)).toEqual([]);
  });
  it("refresh: requested null이고 교정 후속도 아니면 0행 → failed 무쓰기", async () => {
    const a = await seedAuthor(db, "r0", { over: { identityCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-05T00:00:00Z"), profileSnapshot: snapshotOf() } });
    const target = await targetOf("r0");
    await db.update(authors).set({ profileRefreshRequestedAt: null }).where(eq(authors.id, a.id)); // 사용자 "요청 취소"
    const r = await applyAuthorVerdict(db, target, refresh({ sections: { definition: { text: "새", reason: "r" } } }), deps());
    expect(r.outcome).toBe("failed");
    expect(await revisions(a.id)).toEqual([]);
    expect((await row(a.id)).profileSnapshotAtRefresh).toBeNull();
  });
  it("refresh: 선별 뒤 ambiguous로 바뀌면 플래그가 살아 있어도 0행 → failed 무쓰기(§5.1 신원 미확정은 갱신하지 않는다 — select 버킷 1과 같은 술어)", async () => {
    const a = await seedAuthor(db, "amb-race", { over: {
      identityCheckedAt: t("2026-09-01T00:00:00Z"), identityVerdict: "confirmed",
      profileRefreshRequestedAt: t("2026-09-05T00:00:00Z"), profileSnapshot: snapshotOf(),
    } });
    const target = await targetOf("amb-race");
    await db.update(authors).set({ identityVerdict: "ambiguous" }).where(eq(authors.id, a.id)); // 되돌리기·경쟁 회차
    const r = await applyAuthorVerdict(db, target, refresh({ sections: { definition: { text: "새 누구인가", reason: "r" } } }), deps());
    expect(r.outcome).toBe("failed");
    expect(r.failReason).toContain("사람 우선");
    const x = await row(a.id);
    expect(x.profileSnapshotAtRefresh).toBeNull();
    expect(x.profileRefreshRequestedAt).toEqual(t("2026-09-05T00:00:00Z")); // 가드가 0행이라 소비조차 안 했다
    expect(await revisions(a.id)).toEqual([]);
    expect(await ledger(a.id)).toEqual([]);
  });
});

describe("initial — 판정 갈래(§5.1·§11 (6))", () => {
  it("confirmed: 마커·verdict·절 1(소개 create)·links·소속·원장 verify 행(before/after) · reviewedPaperIds=서재·passDVersion=ap1", async () => {
    const a = await seedAuthor(db, "ok", { over: { profileSnapshot: snapshotHitting("ok", 3) } });
    const target = await targetOf("ok");
    const r = await applyAuthorVerdict(db, target, initial(), deps());
    expect(r).toMatchObject({ outcome: "profiled", slug: "ok", cards: 3, mode: "initial", identity: "confirmed", links: 1, droppedLinks: 0, skippedLocked: 0, changes: 0 });
    const x = await row(a.id);
    expect(x.identityCheckedAt).not.toBeNull(); expect(x.verifyAttempts).toBe(0);
    expect(x.identityVerdict).toBe("confirmed"); expect(x.currentAffiliation).toBe("Uni X");
    expect(x.links).toEqual([{ kind: "homepage", url: "https://alive.org", reason: "서재 논문 소속과 대응" }]);
    const secs = await db.select().from(entitySections).where(eq(entitySections.entityId, a.id));
    expect(secs.map((s) => [s.sectionKey, s.text, s.passDVersion])).toEqual([["definition", "누구인가 본문", AUTHOR_PROFILE_VERSION]]);
    const revs = await revisions(a.id);
    expect(revs.map((v) => v.action)).toEqual(["create"]);
    expect(revs[0].reviewedPaperIds).toEqual(target.libraryPaperIds); expect(revs[0].sourcePaperId).toBeNull();
    const L = await ledger(a.id);
    expect(L).toHaveLength(1);
    expect(L[0]).toMatchObject({ action: "verify", verdict: "confirmed", actor: "llm", reason: "겹침 3/3" });
    expect(L[0].before).toMatchObject({ s2AuthorId: "s2-ok", name: "ok", links: null, currentAffiliation: null });
    expect(L[0].after).toMatchObject({ currentAffiliation: "Uni X", links: [{ kind: "homepage", url: "https://alive.org", reason: "서재 논문 소속과 대응" }] });
  });

  it("confirmed + canonicalName: 성 일치면 name 교체·옛 name→aliases·LLM aliases 합류(중복·자기 제외) / 성 불일치면 그 필드만 포기(evidence 기록)", async () => {
    // 0076부터 검증기가 쓰는 이름은 정체성 층(identity_aliases)이고 aliases는 원천에서 다시 맞춘 캐시다(저자 스펙 §17.3).
    const a = await seedAuthor(db, "i-sutskever", { name: "I. Sutskever", over: { profileSnapshot: snapshotHitting("i-sutskever", 3), identityAliases: ["Sutskever, I."], aliases: ["Sutskever, I."] } });
    const r = await applyAuthorVerdict(db, await targetOf("i-sutskever"), initial({ canonicalName: "Ilya Sutskever", aliases: ["Ilya Sutskever", "I. Sutskever", "Ilia Sutskever"] }), deps());
    expect(r.outcome).toBe("profiled");
    const x = await row(a.id);
    expect(x.name).toBe("Ilya Sutskever");
    expect(x.identityAliases).toEqual(["Sutskever, I.", "I. Sutskever", "Ilia Sutskever"]);
    expect(x.aliases).toEqual(["I. Sutskever", "Ilia Sutskever", "Sutskever, I."]); // 캐시 — 코드유닛 순
    expect(x.slug).toBe("i-sutskever"); // slug 불변

    const b = await seedAuthor(db, "naman", { name: "Naman Goyal", over: { profileSnapshot: snapshotHitting("naman", 3) } });
    await applyAuthorVerdict(db, await targetOf("naman"), initial({ canonicalName: "Naman Agarwal" }), deps());
    const y = await row(b.id);
    expect(y.name).toBe("Naman Goyal"); // 포기
    const L = await ledger(b.id);
    expect(JSON.stringify(L[0].evidence)).toContain("Naman Agarwal"); // 포기 사실 기록
  });

  it("🔴 mismatch+후보 통과: s2 재지정·옛 id→s2IdAliases·지표 4·s2 층·스냅샷 2열 null·verdict corrected·원장 correct 행 · 이 회차 절·links 무쓰기·실측 0", async () => {
    const a = await seedAuthor(db, "wrong", { over: { profileSnapshot: snapshotHitting("wrong", 1), hIndex: 5, paperCount: 10, citationCount: 100, authorFetchedAt: t("2026-09-01T00:00:00Z"), s2Affiliations: ["Other Uni"], s2Homepage: "https://other.org", profileSnapshotAtRefresh: snapshotOf() } });
    const measured: string[] = [];
    const r = await applyAuthorVerdict(db, await targetOf("wrong"),
      initial({ identity: { verdict: "mismatch", s2AuthorId: "s2-real", reason: "다른 사람", evidence: ["e"] } }),
      deps({ httpCheck: async (u) => (measured.push(u), true), s2AuthorExists: async (id) => id === "s2-real" }));
    expect(r).toMatchObject({ outcome: "corrected", identity: "corrected→s2-real", links: 0 });
    expect(measured).toEqual([]); // 안 실을 URL에 실 GET 없음
    const x = await row(a.id);
    expect(x.s2AuthorId).toBe("s2-real"); expect(x.s2IdAliases).toEqual(["s2-wrong"]);
    expect(x.identityVerdict).toBe("corrected"); expect(x.identityCheckedAt).not.toBeNull();
    // 소속도 무쓰기 — 정체성이 틀린 재료로 뽑은 LLM 소속은 싣지 않는다(다음 refresh 회차가 쓴다).
    expect(x.currentAffiliation).toBeNull();
    for (const k of ["hIndex", "paperCount", "citationCount", "authorFetchedAt", "s2Homepage", "profileSnapshot", "profileSnapshotAtRefresh"] as const) expect(x[k]).toBeNull();
    expect(x.s2Affiliations).toEqual([]); expect(x.links).toBeNull();
    expect(await revisions(a.id)).toEqual([]);
    const L = await ledger(a.id);
    expect(L[0]).toMatchObject({ action: "correct", verdict: "corrected", actor: "llm" });
    expect(L[0].before).toMatchObject({ s2AuthorId: "s2-wrong", s2IdAliases: [] });
    expect(L[0].after).toMatchObject({ s2AuthorId: "s2-real", s2IdAliases: ["s2-wrong"], currentAffiliation: null }); // after = 실제 저장값
    expect(L[0].evidence).toMatchObject({ candidate: "s2-real", overlap: { k: 1, n: 3 } });
  });

  it("🔴 alias 대칭: 후보가 이미 자기 s2IdAliases에 있으면 빠진다 — '현 id는 alias가 아니다'(setS2·되돌리기와 같은 불변식)", async () => {
    // 되감기 한 번 뒤 다시 교정하는 경로: 현 id s2-back, 옛 별칭에 후보 s2-fwd가 남아 있다.
    const a = await seedAuthor(db, "sym", { s2AuthorId: "s2-back", over: { s2IdAliases: ["s2-fwd", "s2-older"], profileSnapshot: snapshotHitting("sym", 1) } });
    const r = await applyAuthorVerdict(db, await targetOf("sym"),
      initial({ identity: { verdict: "mismatch", s2AuthorId: "s2-fwd", reason: "다시 교정", evidence: [] } }),
      deps({ s2AuthorExists: async (id) => id === "s2-fwd" }));
    expect(r).toMatchObject({ outcome: "corrected", identity: "corrected→s2-fwd" });
    const x = await row(a.id);
    expect(x.s2AuthorId).toBe("s2-fwd");
    expect(x.s2IdAliases).toEqual(["s2-older", "s2-back"]); // 후보 제거 + 옛 id 승계 · 중복 없음
    expect((await ledger(a.id))[0].after).toMatchObject({ s2AuthorId: "s2-fwd", s2IdAliases: ["s2-older", "s2-back"] });
  });

  it("🔴 mismatch 사전 확인 3종 각각 실패 → ambiguous 강등(변경 0·후보·사유 evidence 보존)", async () => {
    // (i) 실재하지 않음
    const a = await seedAuthor(db, "a", { over: { profileSnapshot: snapshotHitting("a", 1) } });
    const mm = (cand: string) => initial({ identity: { verdict: "mismatch", s2AuthorId: cand, reason: "다른 사람", evidence: [] }, sections: { definition: { text: "정의", reason: "r" } } });
    let r = await applyAuthorVerdict(db, await targetOf("a"), mm("ghost"), deps({ s2AuthorExists: async () => false }));
    expect(r).toMatchObject({ outcome: "ambiguous", identity: "ambiguous" });
    expect((await row(a.id)).s2AuthorId).toBe("s2-a");
    expect((await ledger(a.id))[0].evidence).toMatchObject({ candidate: "ghost", failedCheck: "exists" });
    // (ii) 다른 행이 점유 — s2IdAliases 팔
    await seedAuthor(db, "owner", { s2AuthorId: "s2-owner", over: { s2IdAliases: ["s2-old-owner"] } });
    const b = await seedAuthor(db, "b", { over: { profileSnapshot: snapshotHitting("b", 1) } });
    r = await applyAuthorVerdict(db, await targetOf("b"), mm("s2-old-owner"), deps());
    expect(r.outcome).toBe("ambiguous");
    expect((await ledger(b.id))[0].evidence).toMatchObject({ failedCheck: "taken" });
    // (ii)' 같은 점유라도 s2AuthorId 직접 팔(별칭이 아니라 현 id를 지목) — 같은 강등
    const d = await seedAuthor(db, "d", { over: { profileSnapshot: snapshotHitting("d", 1) } });
    r = await applyAuthorVerdict(db, await targetOf("d"), mm("s2-owner"), deps());
    expect(r.outcome).toBe("ambiguous");
    expect((await ledger(d.id))[0].evidence).toMatchObject({ candidate: "s2-owner", failedCheck: "taken" });
    expect((await row(d.id)).s2AuthorId).toBe("s2-d"); // 재지정 없음
    // (iii) 절단 스냅샷 ∧ 겹침 0
    const c = await seedAuthor(db, "c", { over: { profileSnapshot: snapshotHitting("c", 0, { truncated: true }) } });
    r = await applyAuthorVerdict(db, await targetOf("c"), mm("s2-fine"), deps());
    expect(r.outcome).toBe("ambiguous");
    expect((await ledger(c.id))[0].evidence).toMatchObject({ failedCheck: "overlap" });
    // 강등도 ambiguous 갈래 규칙: 절·links 미저장(답에 소개가 있어도) · 절 이력 행도 없다 · 마커는 선다.
    const secs = await db.select().from(entitySections).where(eq(entitySections.entityId, c.id));
    expect(secs).toEqual([]);
    expect(await revisions(c.id)).toEqual([]);
    expect((await row(c.id)).identityCheckedAt).not.toBeNull();
    expect((await row(c.id)).identityVerdict).toBe("ambiguous");
  });

  it("mismatch 무후보 · ambiguous: verdict ambiguous·원장 verify(ambiguous)·절 이력 행 없이 저장된 글 그대로·links·소속 미저장·실측 0", async () => {
    // 대기 중인 갱신 요청을 얹어 둔다 — ambiguous 판정은 그 플래그도 함께 내린다(§5.1: 갱신이 금지되는데
    // 플래그만 남으면 화면은 닫혀 있고("요청 취소" 버튼조차 없다) 러너만 그것을 본다).
    const a = await seedAuthor(db, "amb", { over: { profileSnapshot: snapshotHitting("amb", 0), profileRefreshRequestedAt: t("2026-09-05T00:00:00Z") } });
    // 2026-12-06 '내 서재에서' 멈춤 — 예전엔 이 갈래가 usage 한 칸만 저장했다. 이제 어떤 절도 쓰지 않는다: 이미 저장된 글(전 글)은 그대로이고,
    // 판정에 usage 제안이 실려 와도(손으로 만든 판정 — 파서는 usage를 읽지 않는다) 이력 행도 "버림" 갈래도 생기지 않는다.
    await db.insert(entitySections).values({ entityKind: "author", entityId: a.id, sectionKey: "usage", text: "전 글", actor: "llm" });
    const measured: string[] = [];
    const r = await applyAuthorVerdict(db, await targetOf("amb"), initial({
      identity: { verdict: "ambiguous", s2AuthorId: null, reason: "겹침 0/3", evidence: [] },
      sections: { definition: { text: "정의", reason: "r" }, usage: { text: "새 글", reason: "r" } },
    }), deps({ httpCheck: async (u) => (measured.push(u), true) }));
    expect(r).toMatchObject({ outcome: "ambiguous", links: 0, skippedLocked: 0 });
    expect(r.sections).toEqual({}); // 칸 갈래가 없다 — 회차 로그에 "내 서재에서 버림" 같은 줄이 서지 않는다
    expect(measured).toEqual([]);
    const x = await row(a.id);
    expect(x.identityVerdict).toBe("ambiguous"); expect(x.links).toBeNull(); expect(x.currentAffiliation).toBeNull();
    expect(x.profileRefreshRequestedAt).toBeNull(); // 판정이 대기 중인 갱신 요청을 해제 — 갱신 버킷으로 샐 길이 없다
    expect((await selectAuthorTargets(db, 10)).verify.map((v) => v.slug)).not.toContain("amb");
    expect((await db.select().from(entitySections).where(eq(entitySections.entityId, a.id))).map((s) => [s.sectionKey, s.text])).toEqual([["usage", "전 글"]]);
    // 절 저장을 아예 부르지 않으므로 이력에 no_change 행조차 없다 — "검토하지 않았다"가 정직하게 남는다.
    expect(await revisions(a.id)).toEqual([]);
    expect((await ledger(a.id))[0]).toMatchObject({ action: "verify", verdict: "ambiguous" });
    const b = await seedAuthor(db, "nocand", { over: { profileSnapshot: snapshotHitting("nocand", 0) } });
    const r2 = await applyAuthorVerdict(db, await targetOf("nocand"), initial({ identity: { verdict: "mismatch", s2AuthorId: null, reason: "다른 사람 같으나 후보 없음", evidence: [] } }), deps());
    expect(r2.outcome).toBe("ambiguous");
    expect((await row(b.id)).identityVerdict).toBe("ambiguous");
  });
});

describe("refresh(§4.5·§11 (8))", () => {
  const seedRefresh = (slug: string) => seedAuthor(db, slug, { over: {
    identityCheckedAt: t("2026-09-01T00:00:00Z"), identityVerdict: "confirmed", profileRefreshRequestedAt: t("2026-09-05T00:00:00Z"),
    profileSnapshot: snapshotOf({ citationCount: 1412, topCited: [{ s2Id: "n1", arxivId: null, title: "New One", year: 2026, venue: null, citationCount: 5 }] }),
    profileSnapshotAtRefresh: snapshotOf({ citationCount: 1000 }), links: [{ kind: "homepage", url: "https://old.org", reason: "옛" }],
  } });
  it("전 절 잠김 + links 0: 플래그 소비·AtRefresh 복사·attempts 0·skippedLocked 1·links 유지·원장 행 없음 — 마커는 선다 · 잠긴 usage 글은 이 회차가 건드리지 않는다", async () => {
    const a = await seedRefresh("locked");
    await db.insert(entitySections).values([
      { entityKind: "author", entityId: a.id, sectionKey: "definition", text: "u1", actor: "user", lockedAt: t("2026-09-01T00:00:00Z") },
      { entityKind: "author", entityId: a.id, sectionKey: "usage", text: "u2", actor: "user", lockedAt: t("2026-09-01T00:00:00Z") },
    ]);
    const r = await applyAuthorVerdict(db, await targetOf("locked"), refresh({ sections: { definition: { text: "x", reason: "r" } } }), deps());
    expect(r).toMatchObject({ outcome: "profiled", mode: "refresh", identity: null, skippedLocked: 1, links: 0 });
    expect((await db.select().from(entitySections).where(eq(entitySections.entityId, a.id))).map((s) => [s.sectionKey, s.text]).sort()).toEqual([["definition", "u1"], ["usage", "u2"]]);
    const x = await row(a.id);
    expect(x.profileRefreshRequestedAt).toBeNull(); expect(x.verifyAttempts).toBe(0);
    expect(x.profileSnapshotAtRefresh).toEqual(x.profileSnapshot);
    expect(x.links).toEqual([{ kind: "homepage", url: "https://old.org", reason: "옛" }]);
    expect(await revisions(a.id)).toEqual([]);
    expect(await ledger(a.id)).toEqual([]);
    expect((await selectAuthorTargets(db, 10)).verify.map((v) => v.slug)).not.toContain("locked"); // 버킷 탈락
  });
  it("버킷 2(교정 후속): requested null이어도 corrected ∧ AtRefresh null이면 가드가 통과시킨다 — profiled·AtRefresh 복사·이후 버킷 탈락", async () => {
    // 교정 회차(§5.1 correct)가 절·links·소속을 안 쓰고 끝냈으므로, 첫 프로필은 이 refresh 회차가 쓴다(2단 수렴).
    const a = await seedAuthor(db, "follow", { over: {
      identityCheckedAt: t("2026-09-01T00:00:00Z"), identityVerdict: "corrected", profileRefreshRequestedAt: null,
      profileSnapshot: snapshotOf({ citationCount: 2000 }), profileSnapshotAtRefresh: null,
    } });
    const target = await targetOf("follow");
    expect(target.mode).toBe("refresh");
    const r = await applyAuthorVerdict(db, target, refresh({ sections: { definition: { text: "교정 후 첫 프로필", reason: "첫 작성" } } }), deps());
    expect(r).toMatchObject({ outcome: "profiled", mode: "refresh", identity: null });
    const x = await row(a.id);
    expect(x.profileSnapshotAtRefresh).toEqual(x.profileSnapshot);
    expect(x.verifyAttempts).toBe(0);
    expect((await revisions(a.id)).map((v) => [v.sectionKey, v.action])).toEqual([["definition", "create"]]);
    expect((await selectAuthorTargets(db, 10)).verify.map((v) => v.slug)).not.toContain("follow"); // AtRefresh가 찼다 — 버킷 2 탈락
  });

  it("바꿀 것 없음 → reason null인 no_change 행(글이 있는 소개에 한해)", async () => {
    const a = await seedRefresh("same");
    await db.insert(entitySections).values({ entityKind: "author", entityId: a.id, sectionKey: "definition", text: "그대로", actor: "llm" });
    const r = await applyAuthorVerdict(db, await targetOf("same"), refresh(), deps());
    expect(r).toMatchObject({ outcome: "profiled", mode: "refresh" });
    expect((await revisions(a.id)).map((v) => [v.sectionKey, v.action, v.reason])).toEqual([["definition", "no_change", null]]);
    expect((await db.select().from(entitySections).where(eq(entitySections.entityId, a.id))).map((s) => s.text)).toEqual(["그대로"]);
  });

  it("제안 → reason 앞에 결정론 diff 접두('신규 1편·인용 +412 · ' + changes) · links 교체·소속 갱신 → 원장 profile_set 행", async () => {
    const a = await seedRefresh("chg");
    await db.insert(entitySections).values({ entityKind: "author", entityId: a.id, sectionKey: "definition", text: "old", actor: "llm" });
    const r = await applyAuthorVerdict(db, await targetOf("chg"), refresh({
      sections: { definition: { text: "new", reason: "소속 변경" } }, changes: ["소속이 A에서 B로", "h +2"],
      currentAffiliation: { name: "B", url: "https://b.example.org/", quote: "Now a research scientist at B (since 2024).", asOf: "2024" },
      links: [{ kind: "scholar", url: "https://scholar.google.com/x", reason: "서재 논문과 대응" }],
    }), deps());
    expect(r).toMatchObject({ outcome: "profiled", changes: 2, links: 1 });
    const revs = await revisions(a.id);
    expect(revs.map((v) => [v.sectionKey, v.action, v.reason])).toEqual([
      ["definition", "update", "신규 1편·인용 +412·상위 10 진입 1편 · 소속이 A에서 B로 · h +2 · 소속 변경"], // 접두 어휘는 T2 formatSnapshotDiff 정본(신규·인용·h·논문 수·상위 10 진입)
    ]);
    expect(revs[0].passDVersion).toBe(AUTHOR_PROFILE_VERSION);
    const x = await row(a.id);
    expect(x.currentAffiliation).toBe("B");
    expect(x.links).toEqual([{ kind: "scholar", url: "https://scholar.google.com/x", reason: "서재 논문과 대응" }]);
    const L = await ledger(a.id);
    expect(L).toHaveLength(1);
    expect(L[0]).toMatchObject({ action: "profile_set", verdict: null, actor: "llm" });
    expect(L[0].before).toMatchObject({ links: [{ kind: "homepage", url: "https://old.org", reason: "옛" }], currentAffiliation: null });
    expect(L[0].after).toMatchObject({ currentAffiliation: "B" });
  });
});

describe("links HTTP 실측(§11 (9))", () => {
  it("죽은 항목만 버림(droppedLinks) · 전부 죽으면 기존 links 유지(null이면 null) · 실측 호출 순서 = 파서 순서", async () => {
    const a = await seedAuthor(db, "half", { over: { profileSnapshot: snapshotHitting("half", 3) } });
    const measured: string[] = [];
    const r = await applyAuthorVerdict(db, await targetOf("half"), initial({ links: [
      { kind: "homepage", url: "https://alive.org", reason: "a" }, { kind: "github", url: "https://github.com/dead", reason: "b" },
    ] }), deps({ httpCheck: async (u) => (measured.push(u), !u.includes("dead")) }));
    expect(r).toMatchObject({ links: 1, droppedLinks: 1 });
    expect(measured).toEqual(["https://alive.org", "https://github.com/dead"]);
    expect((await row(a.id)).links).toEqual([{ kind: "homepage", url: "https://alive.org", reason: "a" }]);
    const b = await seedAuthor(db, "dead", { over: { profileSnapshot: snapshotHitting("dead", 3) } });
    const r2 = await applyAuthorVerdict(db, await targetOf("dead"), initial(), deps({ httpCheck: async () => false }));
    expect(r2).toMatchObject({ outcome: "profiled", links: 0, droppedLinks: 1 });
    expect((await row(b.id)).links).toBeNull(); // [] 저장 금지
  });
});

describe("현 소속 = 출처 있는 날짜 있는 관찰(기관 스펙 §16 · 저자 스펙 §16 — relations.ts settleCurrentAffiliation)", () => {
  const seedChecked = (slug: string) => seedAuthor(db, slug, { over: {
    identityCheckedAt: t("2026-09-01T00:00:00Z"), identityVerdict: "confirmed", profileRefreshRequestedAt: t("2026-09-05T00:00:00Z"),
    profileSnapshot: snapshotOf(),
  } });
  /** 11-16 이전 검증기가 남긴 꼴 — 근거에 정체성 사유뿐(출처 없음). */
  const seedUnsourced = (authorId: string, raw: string, validFrom = "2026-10-05") =>
    observeAuthorAffiliation(db, { authorId, raw, validFrom, source: "author_verify", evidence: { revisionId: "old", reason: "겹침 3/3", backfill: true } });
  const seedSourced = (authorId: string, raw: string, validFrom = "2025-03-01") =>
    observeAuthorAffiliation(db, { authorId, raw, validFrom, source: "author_verify", evidence: { revisionId: "old", url: "https://old.example.org/", quote: `I am at ${raw}`, asOf: "2025-03", fetchedAt: "2025-03-02T00:00:00.000Z" } });
  const awaitingIds = async () => (await db.select({ id: authors.id }).from(authors).where(AFFILIATION_AWAITING_USER)).map((r) => r.id);

  it("🔴 출처 확인 → 관찰 근거 { url, quote, asOf, fetchedAt, revisionId } · valid_from = 검증한 날(asOf 없음) · 캐시·원장 after · 원장 affiliationCheck sourced", async () => {
    const a = await seedAuthor(db, "obs", { over: { profileSnapshot: snapshotHitting("obs", 3) } });
    const seen: string[] = [];
    const r = await applyAuthorVerdict(db, await targetOf("obs"), initial(), deps({ fetchPage: fakeFetch(SITE, seen) }));
    expect(r).toMatchObject({ outcome: "profiled", affiliation: "sourced", affiliationReason: null, retractedAffiliations: 0 });
    expect(seen).toEqual([UNI_X.url]); // 받는 것은 트랜잭션 앞 한 번
    const x = await row(a.id);
    const [obs] = await loadAuthorObservations(db, [a.id]);
    const [L] = await ledger(a.id);
    expect(obs).toMatchObject({
      raw: "Uni X", source: "author_verify", validFrom: dateOf(x.identityCheckedAt!), paperId: null,
      evidence: { url: UNI_X.url, quote: UNI_X.quote, asOf: null, revisionId: L.id, mode: "initial", match: "exact" },
    });
    expect(typeof obs.evidence?.fetchedAt).toBe("string");
    expect(x.currentAffiliation).toBe("Uni X");
    expect(L.after).toMatchObject({ currentAffiliation: "Uni X" });
    expect(L.evidence).toMatchObject({ affiliationCheck: { state: "sourced", by: "llm", name: "Uni X", url: UNI_X.url, quote: UNI_X.quote, match: "exact", retracted: [] } });

    // 소속 없는 판정은 관찰을 세우지 않는다(캐시도 그대로 · 원장에 소속 칸 없음)
    const b = await seedAuthor(db, "none", { over: { profileSnapshot: snapshotHitting("none", 3) } });
    const r2 = await applyAuthorVerdict(db, await targetOf("none"), initial({ currentAffiliation: null }), deps());
    expect(r2.affiliation).toBeNull();
    expect(await loadAuthorObservations(db, [b.id])).toEqual([]);
    expect((await row(b.id)).currentAffiliation).toBeNull();
    expect((await ledger(b.id))[0].evidence).not.toHaveProperty("affiliationCheck");
  });

  it("🔴 asOf가 있으면 valid_from = asOf(모자란 자리 01) — 그 페이지가 밝힌 날짜가 '언제부터'가 된다(검증한 날로 몰리지 않는다)", async () => {
    const a = await seedChecked("dated");
    await applyAuthorVerdict(db, await targetOf("dated"), refresh({
      currentAffiliation: { name: "B", url: "https://b.example.org/", quote: "Now a research scientist at B (since 2024).", asOf: "2024-08" },
    }), deps());
    const [obs] = await loadAuthorObservations(db, [a.id]);
    expect(obs).toMatchObject({ raw: "B", validFrom: "2024-08-01", evidence: { asOf: "2024-08", url: "https://b.example.org/" } });
  });

  it("🔴 페이지에 그 문장이 없음 → 새 소속 무쓰기 · 원장 affiliationCheck awaiting(사유·제안·시각) · 사람 차례 술어에 든다", async () => {
    const a = await seedAuthor(db, "noquote", { over: { profileSnapshot: snapshotHitting("noquote", 3) } });
    const pages = { [UNI_X.url]: "<html><body><p>Jane Roe works on vision at Uni X.</p></body></html>" };
    const r = await applyAuthorVerdict(db, await targetOf("noquote"), initial(), deps({ fetchPage: fakeFetch(pages) }));
    expect(r).toMatchObject({ outcome: "profiled", affiliation: "awaiting", affiliationReason: QUOTE_NOT_ON_PAGE });
    expect(await loadAuthorObservations(db, [a.id])).toEqual([]);
    expect((await row(a.id)).currentAffiliation).toBeNull();
    const [L] = await ledger(a.id);
    expect(L.evidence).toMatchObject({ affiliationCheck: { state: "awaiting", reason: QUOTE_NOT_ON_PAGE, proposed: UNI_X, previous: null, retracted: [] } });
    expect(await awaitingIds()).toEqual([a.id]);
  });

  it("페이지를 못 엶(404) → 같은 착지 · 사유가 그 까닭", async () => {
    const a = await seedAuthor(db, "nopage", { over: { profileSnapshot: snapshotHitting("nopage", 3) } });
    const r = await applyAuthorVerdict(db, await targetOf("nopage"), initial(), deps({ fetchPage: fakeFetch({}) }));
    expect(r).toMatchObject({ affiliation: "awaiting", affiliationReason: "페이지를 열지 못함(HTTP 404)" });
    expect((await row(a.id)).currentAffiliation).toBeNull();
  });

  it("🔴 refresh에 출처 있는 소속이 없으면 출처 없는 옛 관찰을 거둔다(자기 id 철회) · 캐시 null · 원장 awaiting(이전 값) · 다시 찾아도 없으면 새 시각으로 이어받는다", async () => {
    const a = await seedChecked("shazeer");
    await seedUnsourced(a.id, "OpenAI");
    expect((await row(a.id)).currentAffiliation).toBe("OpenAI");
    const r = await applyAuthorVerdict(db, await targetOf("shazeer"), refresh({ currentAffiliation: null }), deps());
    expect(r).toMatchObject({ outcome: "profiled", affiliation: "awaiting", affiliationReason: NO_SOURCED_AFFILIATION, retractedAffiliations: 1 });
    expect((await row(a.id)).currentAffiliation).toBeNull();
    expect(await loadAuthorObservations(db, [a.id])).toEqual([]); // 서 있는 관찰 없음
    const [gone] = await loadAuthorObservations(db, [a.id], { includeSuperseded: true });
    expect(gone.supersededBy).toBe(gone.id); // 철회(대신할 값이 없다)
    const [L] = await ledger(a.id);
    expect(L).toMatchObject({ action: "profile_set", before: { currentAffiliation: "OpenAI" }, after: { currentAffiliation: null } });
    expect(L.evidence).toMatchObject({ affiliationCheck: { state: "awaiting", reason: NO_SOURCED_AFFILIATION, proposed: null, previous: "OpenAI", retracted: ["OpenAI"] } });
    expect(await awaitingIds()).toEqual([a.id]);

    // 다시 찾기(갱신 요청) — 요청이 서 있는 동안은 검증기 차례(술어 밖) · 그 회차도 못 찾으면 새 awaiting이 이전 값을 이어받는다
    await db.update(authors).set({ profileRefreshRequestedAt: t("2026-11-17T00:00:00Z") }).where(eq(authors.id, a.id));
    expect(await awaitingIds()).toEqual([]);
    const r2 = await applyAuthorVerdict(db, await targetOf("shazeer"), refresh({ currentAffiliation: null }), deps());
    expect(r2).toMatchObject({ affiliation: "awaiting", retractedAffiliations: 0 });
    const L2 = await ledger(a.id);
    expect(L2).toHaveLength(2);
    expect(L2[1].evidence).toMatchObject({ affiliationCheck: { state: "awaiting", previous: "OpenAI", retracted: [] } });
    expect(await awaitingIds()).toEqual([a.id]);
  });

  it("🔴 출처 있는 새 관찰이 서면 출처 없는 옛 관찰은 그 관찰로 대체된다 — 같은 표기·같은 날이어도(유일 제약 앞에서 먼저 거둔다)", async () => {
    const a = await seedChecked("same-day");
    await seedUnsourced(a.id, "Uni X", dateOf(new Date())); // 오늘 검증기가 출처 없이 적은 같은 값
    const r = await applyAuthorVerdict(db, await targetOf("same-day"), refresh({ currentAffiliation: UNI_X }), deps());
    expect(r).toMatchObject({ affiliation: "sourced", retractedAffiliations: 1 });
    const standing = await loadAuthorObservations(db, [a.id]);
    expect(standing.map((o) => [o.raw, o.evidence?.url])).toEqual([["Uni X", UNI_X.url]]);
    const all = await loadAuthorObservations(db, [a.id], { includeSuperseded: true });
    const old = all.find((o) => o.evidence?.url == null)!;
    expect(old.supersededBy).toBe(standing[0].id);
    expect((await row(a.id)).currentAffiliation).toBe("Uni X");
  });

  it("kept: 제안을 확인하지 못했지만 같은 이름이 이미 출처 있는 값으로 서 있으면 사람 차례가 아니다 · 출처 있는 값은 refresh null에도 그대로(원장 행 없음)", async () => {
    const a = await seedChecked("steady");
    await seedSourced(a.id, "Uni X");
    const r = await applyAuthorVerdict(db, await targetOf("steady"), refresh({ currentAffiliation: UNI_X }), deps({ fetchPage: fakeFetch({}) }));
    expect(r).toMatchObject({ affiliation: "kept", affiliationReason: "페이지를 열지 못함(HTTP 404)", retractedAffiliations: 0 });
    expect((await row(a.id)).currentAffiliation).toBe("Uni X");
    expect(await awaitingIds()).toEqual([]);
    expect((await ledger(a.id))[0].evidence).toMatchObject({ affiliationCheck: { state: "kept", name: "Uni X" } });

    const b = await seedChecked("quiet");
    await seedSourced(b.id, "Lab Q");
    const r2 = await applyAuthorVerdict(db, await targetOf("quiet"), refresh({ currentAffiliation: null }), deps());
    expect(r2).toMatchObject({ affiliation: null, retractedAffiliations: 0 });
    expect((await row(b.id)).currentAffiliation).toBe("Lab Q");
    expect(await ledger(b.id)).toEqual([]);
  });

  it("다른 이름을 확인하지 못하면 출처 있는 지금 값은 그대로 두고 사람 차례(지금 값·제안을 함께 본다)", async () => {
    const a = await seedChecked("mover2");
    await seedSourced(a.id, "Lab Q");
    const r = await applyAuthorVerdict(db, await targetOf("mover2"), refresh({ currentAffiliation: UNI_X }), deps({ fetchPage: fakeFetch({}) }));
    expect(r).toMatchObject({ affiliation: "awaiting" });
    expect((await row(a.id)).currentAffiliation).toBe("Lab Q");
    expect((await ledger(a.id))[0].evidence).toMatchObject({ affiliationCheck: { state: "awaiting", proposed: UNI_X, previous: "Lab Q", retracted: [] } });
  });

  it("refresh: 출처 있는 새 소속은 관찰로 쌓이고(출처 있는 옛 관찰은 그대로 — 기간이 남는다) 캐시는 최신 · 사람이 그 profile_set 행을 되돌리면 관찰이 철회되고 이전 값이 user 관찰로 선다", async () => {
    const a = await seedChecked("mover");
    await seedSourced(a.id, "Uni A");
    await applyAuthorVerdict(db, await targetOf("mover"), refresh({
      currentAffiliation: { name: "B", url: "https://b.example.org/", quote: "Now a research scientist at B (since 2024).", asOf: null },
    }), deps());
    expect((await row(a.id)).currentAffiliation).toBe("B");
    const obs = await loadAuthorObservations(db, [a.id]);
    expect(obs.map((o) => [o.raw, o.source])).toEqual([["Uni A", "author_verify"], ["B", "author_verify"]]);
    const [L] = await ledger(a.id);
    expect(L).toMatchObject({ action: "profile_set", after: { currentAffiliation: "B" }, before: { currentAffiliation: "Uni A" } });
    expect(obs[1].evidence).toMatchObject({ revisionId: L.id, mode: "refresh" });

    // identity-revert API가 부를 자리(revertAuthorAffiliation) — 그 행이 세운 관찰을 철회하고 before 값으로
    const r = await revertAuthorAffiliation(db, { authorId: a.id, revisionId: L.id, restored: L.before!.currentAffiliation, at: t("2026-11-16T00:00:00Z") });
    expect(r).toEqual({ currentAffiliation: "Uni A", retracted: 1, observed: true });
    expect((await loadAuthorObservations(db, [a.id])).map((o) => [o.raw, o.source])).toEqual([["Uni A", "author_verify"], ["Uni A", "user"]]);
  });

  it("교정·모호 갈래는 소속을 다루지 않는다 — 페이지를 받지 않는다", async () => {
    await seedAuthor(db, "amb2", { over: { profileSnapshot: snapshotHitting("amb2", 0) } });
    const seen: string[] = [];
    const r = await applyAuthorVerdict(db, await targetOf("amb2"), initial({ identity: { verdict: "ambiguous", s2AuthorId: null, reason: "r", evidence: [] } }), deps({ fetchPage: fakeFetch(SITE, seen) }));
    expect(r).toMatchObject({ outcome: "ambiguous", affiliation: null });
    expect(seen).toEqual([]);
  });
});

describe("규칙에 걸린 제안 · 다른 이름 · 지금 소속만 다시 찾기(2026-11-24 — 저자 스펙 §16.2·§16.6)", () => {
  const seedChecked = (slug: string, over: Partial<typeof authors.$inferInsert> = {}) => seedAuthor(db, slug, { over: {
    identityCheckedAt: t("2026-09-01T00:00:00Z"), identityVerdict: "confirmed", profileRefreshRequestedAt: t("2026-11-20T00:00:00Z"),
    profileSnapshot: snapshotOf(), ...over,
  } });
  const awaitingIds = async () => (await db.select({ id: authors.id }).from(authors).where(AFFILIATION_AWAITING_USER)).map((r) => r.id);
  const SSI_PAGE = { "https://ssi.example/updates": "<h1>Updates</h1><p>As of July 2025, I will be CEO of SSI. — Ilya</p>" };
  const SSI = { name: "Safe Superintelligence Inc.", url: "https://ssi.example/updates", quote: "As of July 2025, I will be CEO of SSI.", asOf: "2025-07" };
  /** 지금 소속이 사람 차례로 열린 저자 — 원장 awaiting 한 줄(검증기가 남긴 것). */
  const openAwaitingRow = (authorId: string, at = "2026-11-16T00:00:00Z") => db.insert(authorIdentityRevisions).values({
    authorId, action: "profile_set", actor: "llm", createdAt: t(at),
    evidence: { affiliationCheck: { state: "awaiting", reason: NO_SOURCED_AFFILIATION, proposed: null, previous: "Uni X", retracted: ["Uni X"], at } },
  });

  it("🔴 규칙에 걸린 제안도 버리지 않는다 — 제안(꼴 그대로)과 까닭이 awaiting에 · 페이지는 받지 않는다 · 사람 차례에 든다", async () => {
    const a = await seedAuthor(db, "lacks", { over: { profileSnapshot: snapshotHitting("lacks", 3) } });
    const seen: string[] = [];
    const quoteNoName = { ...UNI_X, quote: "Jane Roe teaches computer science" };
    const r = await applyAuthorVerdict(db, await targetOf("lacks"), initial({ currentAffiliation: quoteNoName }), deps({ fetchPage: fakeFetch(SITE, seen) }));
    expect(r).toMatchObject({ outcome: "profiled", affiliation: "awaiting", affiliationReason: AFFILIATION_PROBLEM_REASON.quote_lacks_name });
    expect(seen).toEqual([]); // 규칙에 걸린 제안은 받지 않는다
    const [L] = await ledger(a.id);
    expect(L.evidence).toMatchObject({ affiliationCheck: { state: "awaiting", reason: AFFILIATION_PROBLEM_REASON.quote_lacks_name, proposed: quoteNoName } });
    expect(await awaitingIds()).toEqual([a.id]);
    expect(await loadAuthorObservations(db, [a.id])).toEqual([]);

    // 칸이 빈 제안(문장 없음)도 — 남는 것은 이름·주소
    const b = await seedAuthor(db, "noquote2", { over: { profileSnapshot: snapshotHitting("noquote2", 3) } });
    const r2 = await applyAuthorVerdict(db, await targetOf("noquote2"), initial({ currentAffiliation: { ...UNI_X, quote: "" } }), deps());
    expect(r2.affiliationReason).toBe(AFFILIATION_PROBLEM_REASON.no_quote);
    expect((await ledger(b.id))[0].evidence).toMatchObject({ affiliationCheck: { state: "awaiting", proposed: { name: "Uni X", url: UNI_X.url, quote: "" } } });
  });

  it("🔴 문장이 그 기관의 다른 이름(표기 원장 — SSI)을 쓰면 받는다 · 표기가 없으면 규칙에 걸려 사유와 함께 남는다", async () => {
    const without = await seedChecked("ilya-a");
    const r0 = await applyAuthorVerdict(db, await targetOf("ilya-a"), refresh({ currentAffiliation: SSI }), deps({ fetchPage: fakeFetch(SSI_PAGE) }));
    expect(r0).toMatchObject({ affiliation: "awaiting", affiliationReason: AFFILIATION_PROBLEM_REASON.quote_lacks_name });
    expect((await ledger(without.id))[0].evidence).toMatchObject({ affiliationCheck: { proposed: SSI } });

    const inst = await seedInstitution(db, "safe-superintelligence-inc", { name: "Safe Superintelligence Inc." });
    await seedAlias(db, "SSI", inst);
    const a = await seedChecked("ilya-b");
    const r = await applyAuthorVerdict(db, await targetOf("ilya-b"), refresh({ currentAffiliation: SSI }), deps({ fetchPage: fakeFetch(SSI_PAGE) }));
    expect(r).toMatchObject({ affiliation: "sourced" });
    const [obs] = await loadAuthorObservations(db, [a.id]);
    expect(obs).toMatchObject({ raw: "Safe Superintelligence Inc.", validFrom: "2025-07-01", evidence: { url: SSI.url, quote: SSI.quote, match: "exact" } });
  });

  it("🔴 지금 소속만 다시 찾기(affiliation 회차): 신원·절·links·스냅샷 기준 무쓰기 · 요청은 남기고(다음 회차가 전체 갱신) 시도 0 · 원장 profile_set 한 줄('지금 소속만 다시 찾음')", async () => {
    const a = await seedChecked("aff-only", { verifyAttempts: 2, links: [{ kind: "homepage", url: "https://old.org", reason: "r" }] });
    await openAwaitingRow(a.id);
    const target = await targetOf("aff-only");
    expect(target.mode).toBe("affiliation"); // 갱신 요청 + 열린 awaiting → 짧은 회차(select 버킷 1)
    const before = await row(a.id);
    const r = await applyAuthorVerdict(db, target, { mode: "affiliation", currentAffiliation: UNI_X }, deps());
    expect(r).toMatchObject({ outcome: "profiled", mode: "affiliation", affiliation: "sourced", links: 0 });
    const x = await row(a.id);
    expect(x).toMatchObject({ verifyAttempts: 0, currentAffiliation: "Uni X", links: before.links, identityVerdict: "confirmed" });
    // 요청 하나 = 소속 먼저, 그다음 전체 갱신 — 소속 회차는 요청을 내리지 않고, 다음 선별은 같은 요청을 refresh로 잡는다(select 버킷 1).
    expect(x.profileRefreshRequestedAt).toEqual(before.profileRefreshRequestedAt);
    expect(before.profileRefreshRequestedAt).not.toBeNull();
    expect((await targetOf("aff-only")).mode).toBe("refresh");
    expect(x.profileSnapshotAtRefresh).toEqual(before.profileSnapshotAtRefresh); // 프로필 갱신이 아니다 — diff 기준을 옮기지 않는다
    expect(await revisions(a.id)).toEqual([]); // 절 무쓰기
    const L = await ledger(a.id);
    expect(L).toHaveLength(2);
    expect(L[1]).toMatchObject({ action: "profile_set", actor: "llm", reason: AFFILIATION_ONLY_REASON, evidence: { mode: "affiliation", affiliationCheck: { state: "sourced", name: "Uni X" } } });
    const [obs] = await loadAuthorObservations(db, [a.id]);
    expect(obs.evidence).toMatchObject({ mode: "affiliation", revisionId: L[1].id });
    expect(await awaitingIds()).toEqual([]);
  });

  it("affiliation 회차가 또 못 찾으면 새 시각의 awaiting(이전 값을 이어받는다) — 카드가 돌아온다", async () => {
    const a = await seedChecked("aff-again");
    await openAwaitingRow(a.id);
    const r = await applyAuthorVerdict(db, await targetOf("aff-again"), { mode: "affiliation", currentAffiliation: null }, deps());
    expect(r).toMatchObject({ affiliation: "awaiting", affiliationReason: NO_SOURCED_AFFILIATION });
    const L = await ledger(a.id);
    expect(L).toHaveLength(2);
    expect(L[1].evidence).toMatchObject({ affiliationCheck: { state: "awaiting", previous: "Uni X", proposed: null } });
    // 요청이 남아 있는 동안은 기계 차례 — 다음 회차가 전체 갱신(같은 요청의 둘째 걸음). 전체 갱신이 요청을 내리면 다시 사람 차례.
    expect(await awaitingIds()).toEqual([]);
    expect((await targetOf("aff-again")).mode).toBe("refresh");
    await db.update(authors).set({ profileRefreshRequestedAt: null }).where(eq(authors.id, a.id));
    expect(await awaitingIds()).toEqual([a.id]);
  });

  it("🔴 affiliation 회차 가드 — 선별 뒤 사람이 출처를 넣었거나 모름으로 뒀으면 0행 → failed(사람 우선) · 아무것도 쓰지 않는다", async () => {
    const a = await seedChecked("aff-human");
    await openAwaitingRow(a.id);
    const target = await targetOf("aff-human");
    await db.insert(authorIdentityRevisions).values({
      authorId: a.id, action: "profile_set", actor: "user", createdAt: t("2026-11-21T00:00:00Z"),
      evidence: { affiliationCheck: { state: "sourced", by: "user", name: "Lab Q", url: "https://q.org/", quote: "at Lab Q since 2024", asOf: null, fetchedAt: "x", match: "exact", retracted: [] } },
    });
    const r = await applyAuthorVerdict(db, target, { mode: "affiliation", currentAffiliation: UNI_X }, deps());
    expect(r).toMatchObject({ outcome: "failed" });
    expect(await ledger(a.id)).toHaveLength(2);
    expect((await row(a.id)).profileRefreshRequestedAt).not.toBeNull();
  });
});

describe("noteAuthorAttempt(§4.7) · surnameMatches", () => {
  it("unparsed: verify_attempts +1(트랜잭션 밖 단일 문장) — 3회면 select 제외", async () => {
    const a = await seedAuthor(db, "flaky", { over: { profileSnapshot: snapshotOf() } });
    const target = await targetOf("flaky");
    await noteAuthorAttempt(db, target, "unparsed"); await noteAuthorAttempt(db, target, "unparsed");
    expect((await row(a.id)).verifyAttempts).toBe(2);
    expect((await selectAuthorTargets(db, 10)).verify.map((v) => v.slug)).toEqual(["flaky"]);
    await noteAuthorAttempt(db, target, "unparsed");
    expect((await selectAuthorTargets(db, 10)).verify).toEqual([]);
  });
  it("failed(호출 실패): verify_attempts 그대로 — 몇 번이든 select에 남는다", async () => {
    const a = await seedAuthor(db, "down", { over: { profileSnapshot: snapshotOf() } });
    const target = await targetOf("down");
    for (let i = 0; i < 3; i++) await noteAuthorAttempt(db, target, "failed");
    expect((await row(a.id)).verifyAttempts).toBe(0);
    expect((await selectAuthorTargets(db, 10)).verify.map((v) => v.slug)).toEqual(["down"]);
  });
  it("surnameMatches: 마지막 토큰(대소문자·NFC·구두점 무시)이 알려진 이름 중 하나의 성과 같을 때만", () => {
    expect(surnameMatches("Ilya Sutskever", ["I. Sutskever"])).toBe(true);
    expect(surnameMatches("Aurélien Rodriguez", ["Aur'elien Rodriguez"])).toBe(true);
    expect(surnameMatches("Naman Agarwal", ["Naman Goyal", "N. Goyal"])).toBe(false);
    expect(surnameMatches("Sutskever", [])).toBe(false);
  });
});
