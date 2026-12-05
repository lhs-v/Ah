// 저자 검증기 선별(스펙 §4.2 · §16.6) — 순수 읽기. auto 2버킷은 항상 []. verify 버킷 = 갱신 → 교정 후속 → 최초 → 지금 소속 다시 찾기(넷째는 아래 "지금 소속 다시 찾기" describe).
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authorIdentityRevisions, authors, entityRevisions } from "@/db/schema";
import { AFFILIATION_RECHECK_DAYS, selectAuthorTargets, countAuthorVerifyTargets } from "@/verify/author/select";
import { seedAuthor, snapshotOf } from "./author-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const t = (iso: string) => new Date(iso);

describe("selectAuthorTargets — 갱신·교정 후속·최초 버킷·결정론", () => {
  it("버킷 순서: 갱신(requested asc) → 교정 후속(slug asc) → 최초(편수 desc→slug asc) · mode · auto []", async () => {
    // 최초: 편수 desc → slug asc(코드유닛). b-first(4편)가 a-second(3편)보다 앞, 동률은 slug.
    await seedAuthor(db, "b-first", { papers: 4, over: { profileSnapshot: snapshotOf() } });
    await seedAuthor(db, "a-second", { papers: 3, over: { profileSnapshot: snapshotOf() } });
    await seedAuthor(db, "c-third", { papers: 3, over: { profileSnapshot: snapshotOf() } });
    // 갱신: requested asc — late가 early보다 뒤.
    await seedAuthor(db, "late", { over: { identityCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-03T00:00:00Z") } });
    await seedAuthor(db, "early", { over: { identityCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-02T00:00:00Z") } });
    // 교정 후속(2단 수렴): corrected ∧ snapshot ∧ atRefresh null.
    await seedAuthor(db, "fixed", { over: { identityCheckedAt: t("2026-09-01T00:00:00Z"), identityVerdict: "corrected", profileSnapshot: snapshotOf(), profileSnapshotAtRefresh: null } });

    const sel = await selectAuthorTargets(db, 10);
    expect(sel.autoApprove).toEqual([]);
    expect(sel.autoReject).toEqual([]);
    expect(sel.verify.map((x) => [x.slug, x.mode])).toEqual([
      ["early", "refresh"], ["late", "refresh"], ["fixed", "refresh"],
      ["b-first", "initial"], ["a-second", "initial"], ["c-third", "initial"],
    ]);
    const b = sel.verify.find((x) => x.slug === "b-first")!;
    expect(b.libraryPaperCount).toBe(4);
    expect(b.libraryPaperIds).toHaveLength(4);
    expect(b.snapshotPresent).toBe(true);
    expect(b.s2AuthorId).toBe("s2-b-first");
    // 순수 읽기 — 마커가 안 변했다.
    const rows = await db.select({ c: authors.identityCheckedAt }).from(authors).where(eq(authors.slug, "b-first"));
    expect(rows[0].c).toBeNull();
  });

  it("최초 버킷 자격: 3편 미만·s2 없음·스냅샷 없음·이미 검증·attempts≥3은 제외 — 3편 도달은 매 select 카운트", async () => {
    await seedAuthor(db, "two", { papers: 2, over: { profileSnapshot: snapshotOf() } });
    await seedAuthor(db, "no-s2", { s2AuthorId: null, over: { profileSnapshot: snapshotOf() } });
    await seedAuthor(db, "no-snap", { over: { profileSnapshot: null } });
    await seedAuthor(db, "done", { over: { profileSnapshot: snapshotOf(), identityCheckedAt: t("2026-09-01T00:00:00Z") } });
    await seedAuthor(db, "tired", { over: { profileSnapshot: snapshotOf(), verifyAttempts: 3 } });
    const ok = await seedAuthor(db, "ok", { over: { profileSnapshot: snapshotOf() } });
    expect((await selectAuthorTargets(db, 10)).verify.map((x) => x.slug)).toEqual(["ok"]);
    // 3편 도달 자동 편입(별도 플래그 없음): two에 논문 1편이 더 붙으면 다음 select에 나타난다.
    const [p] = await db.insert((await import("@/db/schema")).papers).values({ title: "third", status: "ready" }).returning();
    const [two] = await db.select({ id: authors.id }).from(authors).where(eq(authors.slug, "two"));
    await db.insert((await import("@/db/schema")).paperAuthors).values({ paperId: p.id, authorId: two.id, position: 0 });
    expect((await selectAuthorTargets(db, 10)).verify.map((x) => x.slug)).toEqual(["ok", "two"]);
    void ok;
  });

  it("limit은 verify만 자른다 · attempts≥3은 갱신·후속 버킷에서도 제외 · countAuthorVerifyTargets = 전량", async () => {
    await seedAuthor(db, "r1", { over: { identityCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-02T00:00:00Z") } });
    await seedAuthor(db, "r-tired", { over: { identityCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-02T00:00:00Z"), verifyAttempts: 3 } });
    await seedAuthor(db, "i1", { over: { profileSnapshot: snapshotOf() } });
    await seedAuthor(db, "i2", { over: { profileSnapshot: snapshotOf() } });
    expect((await selectAuthorTargets(db, 2)).verify.map((x) => x.slug)).toEqual(["r1", "i1"]);
    expect((await selectAuthorTargets(db, 0)).verify).toEqual([]);
    expect(await countAuthorVerifyTargets(db)).toBe(3);
  });

  it("교정 후속 버킷은 checked_at이 선 저자만(apply refresh 가드와 정합) — 재검증으로 checked_at이 내려간 corrected는 initial로 잡힌다", async () => {
    // 재검증 API가 checked_at을 null로 내린 corrected 저자. 버킷 2가 잡으면 refresh 가드 0행 → failed →
    // attempts 3회 → 영구 탈락(수렴 구멍)이라, 버킷 3(initial)이 잡아야 initial 가드(checked is null)와 맞는다.
    await seedAuthor(db, "revalidate", { over: {
      identityCheckedAt: null, identityVerdict: "corrected", profileSnapshot: snapshotOf(), profileSnapshotAtRefresh: null,
    } });
    expect((await selectAuthorTargets(db, 10)).verify.map((x) => [x.slug, x.mode])).toEqual([["revalidate", "initial"]]);
  });

  it("갱신 버킷은 ambiguous 저자를 집지 않는다(§5.1 신원 미확정은 갱신하지 않는다) — 남은 플래그도 무효 · 판정 null·confirmed는 통과", async () => {
    // 도달 경로: 갱신 요청 → 재검증 → 최초 회차가 ambiguous 판정. 플래그가 살아 있으면 이 버킷(판정 무관)이
    // refresh로 끌어와 definition·links·소속을 의심스러운 정체성으로 쓴다. NOT_AMBIGUOUS를 빼면 이 단언이 깨진다.
    await seedAuthor(db, "amb", { over: {
      identityCheckedAt: t("2026-09-01T00:00:00Z"), identityVerdict: "ambiguous",
      profileRefreshRequestedAt: t("2026-09-02T00:00:00Z"), profileSnapshot: snapshotOf(),
    } });
    expect((await selectAuthorTargets(db, 10)).verify).toEqual([]); // 버킷 2(corrected 아님)·3(checked 섰음)도 아니다
    // NULL 판정(아직 검증 전 마커만 선 경계 행)은 떨구면 안 된다 — SQL ne가 NULL을 먹는 함정.
    await seedAuthor(db, "novd", { over: { identityCheckedAt: t("2026-09-01T00:00:00Z"), identityVerdict: null, profileRefreshRequestedAt: t("2026-09-03T00:00:00Z") } });
    await seedAuthor(db, "conf", { over: { identityCheckedAt: t("2026-09-01T00:00:00Z"), identityVerdict: "confirmed", profileRefreshRequestedAt: t("2026-09-04T00:00:00Z") } });
    expect((await selectAuthorTargets(db, 10)).verify.map((x) => [x.slug, x.mode])).toEqual([["novd", "refresh"], ["conf", "refresh"]]);
  });

  it("2단 수렴(§4.2 버킷 2): corrected → 스냅샷 채움 → refresh 재선정 → AtRefresh 채워지면 탈락 · 갱신 요청과 겹쳐도 1회만", async () => {
    const a = await seedAuthor(db, "fixed", { over: { identityCheckedAt: t("2026-09-01T00:00:00Z"), identityVerdict: "corrected", profileSnapshot: null } });
    expect((await selectAuthorTargets(db, 10)).verify).toEqual([]); // 스냅샷 없음 — 주간 수확 대기
    await db.update(authors).set({ profileSnapshot: snapshotOf() }).where(eq(authors.id, a.id));
    let sel = await selectAuthorTargets(db, 10);
    expect(sel.verify.map((x) => [x.slug, x.mode])).toEqual([["fixed", "refresh"]]);
    // 갱신 버튼까지 눌린 상태 — 버킷 1·2 둘 다 술어를 만족해도 대상은 1회(id dedup).
    await db.update(authors).set({ profileRefreshRequestedAt: t("2026-09-05T00:00:00Z") }).where(eq(authors.id, a.id));
    sel = await selectAuthorTargets(db, 10);
    expect(sel.verify).toHaveLength(1);
    await db.update(authors).set({ profileRefreshRequestedAt: null, profileSnapshotAtRefresh: snapshotOf() }).where(eq(authors.id, a.id));
    expect((await selectAuthorTargets(db, 10)).verify).toEqual([]);
  });
});

describe("'내 서재에서' 짧은 회차는 없다 — 2026-12-06 멈춤(호출 종류 설계 §4)", () => {
  it("마지막 검토 뒤 서재 논문이 붙은 저자도 '내 서재에서' 대상으로 뽑지 않는다", async () => {
    // 고정값: 확인된 저자 · 서재 3편 · 마지막 LLM 검토가 본 것은 2편(검토 뒤 새 논문 1편) · 다른 묶음 조건(갱신 요청·교정·최초·소속 대기) 없음
    const a = await seedAuthor(db, "grown", { papers: 3, over: { identityCheckedAt: t("2026-10-01T00:00:00Z"), identityVerdict: "confirmed" } });
    await db.insert(entityRevisions).values({
      entityKind: "author", entityId: a.id, sectionKey: "usage", action: "update", actor: "llm",
      reviewedPaperIds: a.paperIds.slice(0, 2), passDVersion: "ap3", createdAt: t("2026-11-01T00:00:00Z"),
    });
    const sel = await selectAuthorTargets(db, 10);
    expect(sel.verify.map((x) => x.slug)).not.toContain("grown");
    expect(sel.verify.every((x) => x.mode !== ("library" as string))).toBe(true);
  });
});

describe("지금 소속 다시 찾기(저자 스펙 §16.6) — 버킷 1의 갈래 · 버킷 4(마지막 확인 AFFILIATION_RECHECK_DAYS일 뒤)", () => {
  const NOW = t("2026-12-20T00:00:00Z");
  const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
  const settled = { identityCheckedAt: t("2026-09-01T00:00:00Z"), identityVerdict: "confirmed" as const, profileSnapshot: snapshotOf(), profileSnapshotAtRefresh: snapshotOf() };
  const check = (state: "awaiting" | "sourced", extra: Record<string, unknown> = {}) => state === "awaiting"
    ? { affiliationCheck: { state, reason: "r", proposed: null, previous: null, retracted: [], at: "x", ...extra } }
    : { affiliationCheck: { state, by: "llm", name: "Lab", url: "https://l.org/", quote: "at Lab Q now", asOf: null, fetchedAt: "x", match: "exact", retracted: [] } };
  const seed = async (slug: string, rows: { state: "awaiting" | "sourced"; at: Date; extra?: Record<string, unknown> }[], over: Partial<typeof authors.$inferInsert> = {}) => {
    const a = await seedAuthor(db, slug, { over: { ...settled, ...over } });
    for (const r of rows) await db.insert(authorIdentityRevisions).values({ authorId: a.id, action: "profile_set", actor: "llm", createdAt: r.at, evidence: check(r.state, r.extra) });
    return a.id;
  };

  it("🔴 요청이 서면 곧바로(버킷 1 — 열린 awaiting이면 affiliation, 아니면 refresh) · 요청이 없으면 마지막 확인 30일 뒤(버킷 4 — 오래된 순) · 그 전·닫힘·출처 확인·모호·시도 3회·합쳐진 행은 아니다", async () => {
    expect(AFFILIATION_RECHECK_DAYS).toBe(30);
    await seed("asked", [{ state: "awaiting", at: daysAgo(2) }], { profileRefreshRequestedAt: daysAgo(1) });
    await seed("plain-refresh", [], { profileRefreshRequestedAt: daysAgo(0.5) });
    await seed("due-old", [{ state: "awaiting", at: daysAgo(45) }]);
    await seed("due-edge", [{ state: "awaiting", at: daysAgo(AFFILIATION_RECHECK_DAYS) }]);
    await seed("fresh", [{ state: "awaiting", at: daysAgo(AFFILIATION_RECHECK_DAYS - 1) }]);
    await seed("closed", [{ state: "awaiting", at: daysAgo(60), extra: { closed: { by: "user", choice: "unknown", at: "y" } } }]);
    await seed("sourced-after", [{ state: "awaiting", at: daysAgo(60) }, { state: "sourced", at: daysAgo(40) }]);
    await seed("amb", [{ state: "awaiting", at: daysAgo(60) }], { identityVerdict: "ambiguous" });
    await seed("tried3", [{ state: "awaiting", at: daysAgo(60) }], { verifyAttempts: 3 });
    const keeper = await seed("keeper", []);
    await seed("merged", [{ state: "awaiting", at: daysAgo(60) }], { mergedIntoId: keeper });

    const sel = await selectAuthorTargets(db, 50, NOW);
    expect(sel.verify.map((x) => [x.slug, x.mode])).toEqual([
      ["asked", "affiliation"], ["plain-refresh", "refresh"], // 버킷 1 — 요청 시각 순
      ["due-old", "affiliation"], ["due-edge", "affiliation"], // 버킷 4 — 마지막 확인이 오래된 순(30일째부터)
    ]);
    // 하루 뒤에는 fresh도 차례 · 순수 읽기(마커 불변)
    expect((await selectAuthorTargets(db, 50, new Date(NOW.getTime() + 86_400_000))).verify.map((x) => x.slug)).toContain("fresh");
  });

  it("요청 하나 = 소속 먼저, 그다음 전체 갱신 — 열린 awaiting이 요청보다 새로우면(그 요청의 소속 회차가 이미 돌았다) refresh", async () => {
    await seed("leg-done", [{ state: "awaiting", at: daysAgo(0.5) }], { profileRefreshRequestedAt: daysAgo(1) });
    await seed("leg-due", [{ state: "awaiting", at: daysAgo(1.5) }], { profileRefreshRequestedAt: daysAgo(1) });
    const sel = await selectAuthorTargets(db, 50, NOW);
    expect(sel.verify.map((x) => [x.slug, x.mode])).toEqual([["leg-done", "refresh"], ["leg-due", "affiliation"]]);
  });

  it("버킷 4는 최초·갱신 뒤 — 같은 저자가 두 버킷이면 앞 버킷(요청)으로 한 번", async () => {
    await seedAuthor(db, "new-one", { papers: 3, over: { profileSnapshot: snapshotOf() } }); // 최초
    await seed("due", [{ state: "awaiting", at: daysAgo(90) }]);
    await seed("both", [{ state: "awaiting", at: daysAgo(90) }], { profileRefreshRequestedAt: daysAgo(1) });
    const sel = await selectAuthorTargets(db, 50, NOW);
    expect(sel.verify.map((x) => [x.slug, x.mode])).toEqual([["both", "affiliation"], ["new-one", "initial"], ["due", "affiliation"]]);
  });
});
