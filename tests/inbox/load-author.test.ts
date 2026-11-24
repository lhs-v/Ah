/**
 * 저자 신원 흐름 로더(src/inbox/load-author.ts) — 스펙 §2 author 행.
 *   ① ambiguous ∧ checked만(재검증 대기 제외 — counts와 같은 술어) ② 서재 편수 내림 → slug ③ 겹침 = 저자 상세(authorDetail)와 같은 computeOverlap·같은 입력 — 두 값이 같다
 *   ④ 제목 최대 3 + 나머지 수(상세 타임라인 순) ⑤ 최신 원장 사유 · S2 프로필 URL · 저자 페이지 주소 · 스냅샷 없으면 겹침 null
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { authorIdentityRevisions, authors, paperAuthors, papers, type AuthorProfileSnapshot } from "@/db/schema";
import { loadAuthorDeck, type AuthorAffiliationItem, type AuthorIdentityItem, type AuthorItem } from "@/inbox/load-author";
import { authorDetail } from "@/classify/lens-queries";
import { observeAuthorAffiliation } from "@/institutions/relations";

/** 신원 카드로 좁힌다(아니면 실패). */
function identity(it: AuthorItem | undefined): AuthorIdentityItem {
  if (it?.kind !== "identity") throw new Error(`신원 카드가 아님: ${it?.kind}`);
  return it;
}
function affiliation(it: AuthorItem | undefined): AuthorAffiliationItem {
  if (it?.kind !== "affiliation") throw new Error(`소속 카드가 아님: ${it?.kind}`);
  return it;
}

/** 사람에게 물을 만한 저자로 세운다(src/authors/worth-asking.ts — 팀 보고서를 뺀 서재 논문 3편 이상): 그 저자 혼자 쓴 서재 논문 n편
 *  (발행일 2030년 — 원래 논문 뒤 · S2·arXiv id 없음 — 겹침 k는 그대로, N만 는다). */
async function soloPapers(db: TestDb, authorId: string, slug: string, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    const [p] = await db.insert(papers).values({ title: `${slug}-x${i}`, publicationDate: `2030-01-0${i + 1}` }).returning();
    await db.insert(paperAuthors).values({ paperId: p.id, authorId, position: 0 });
  }
}

const snap = (s2Ids: string[], truncated = false): AuthorProfileSnapshot => ({
  fetchedAt: "2026-10-01T00:00:00Z", hIndex: 10, paperCount: 50, citationCount: 1000, truncated,
  topCited: s2Ids.map((s2Id) => ({ s2Id, arxivId: null, title: s2Id, year: 2020, venue: null, citationCount: 1 })), recent: [],
});

describe("loadAuthorDeck", () => {
  it("ambiguous ∧ checked만, 편수 내림 → slug, 겹침·제목·사유·링크", async () => {
    const db = await createTestDb();
    const ps = await db.insert(papers).values([
      { title: "P1", publicationDate: "2019-01", s2Id: "s-1" },
      { title: "P2", publicationDate: "2020-01", s2Id: "s-2" },
      { title: "P3", publicationDate: "2021-01", arxivId: "2101.00003v2" },
      { title: "P4", publicationDate: "2022-01", s2Id: "s-4" },
      { title: "P5", publicationDate: null, s2Id: "s-5" },
    ]).returning();
    const [many, fewB, fewA, sure, waiting] = await db.insert(authors).values([
      { name: "Many Papers", slug: "many", s2AuthorId: "111", identityVerdict: "ambiguous", identityCheckedAt: new Date(),
        profileSnapshot: { ...snap(["s-1", "s-4"]), recent: [{ s2Id: "x", arxivId: "2101.00003", title: "P3", year: 2021, venue: null, citationCount: 1 }] } },
      { name: "Bee", slug: "bee", identityVerdict: "ambiguous", identityCheckedAt: new Date() }, // 스냅샷 없음 · s2 id 없음
      { name: "Ay", slug: "ay", s2AuthorId: "222", identityVerdict: "ambiguous", identityCheckedAt: new Date(), profileSnapshot: snap([], true) },
      { name: "Sure", slug: "sure", identityVerdict: "confirmed", identityCheckedAt: new Date() }, // 대상 밖(확정)
      { name: "Waiting", slug: "waiting", identityVerdict: "ambiguous" },                          // 대상 밖(재검증 대기 — 검증기 차례)
    ]).returning();
    await db.insert(paperAuthors).values([
      ...ps.map((p, i) => ({ paperId: p.id, authorId: many.id, position: i })),
      { paperId: ps[0].id, authorId: fewB.id, position: 1 },
      { paperId: ps[1].id, authorId: fewA.id, position: 1 },
      { paperId: ps[0].id, authorId: sure.id, position: 2 },
      ...ps.map((p, i) => ({ paperId: p.id, authorId: waiting.id, position: 10 + i })), // 편수가 많아도 빠진다
    ]);
    await soloPapers(db, fewB.id, "bee", 2); // 1편 → 3편(사람에게 물을 만한 저자)
    await soloPapers(db, fewA.id, "ay", 2);
    await soloPapers(db, sure.id, "sure", 2);
    await db.insert(authorIdentityRevisions).values([
      { authorId: many.id, action: "verify", verdict: "confirmed", reason: "옛 사유", actor: "llm", createdAt: new Date("2026-09-01T00:00:00Z") },
      { authorId: many.id, action: "verify", verdict: "ambiguous", reason: "동명이인 의심", actor: "llm", createdAt: new Date("2026-09-20T00:00:00Z") },
      // 사람 행(되돌리기·지정)이 더 최신이어도 근거 사유는 검증기 행의 것이다.
      { authorId: many.id, action: "revert", verdict: null, reason: "사용자 되돌리기 #x", actor: "user", createdAt: new Date("2026-09-25T00:00:00Z") },
    ]);

    const deck = await loadAuthorDeck(db);
    expect(deck.map((d) => (d.kind === "pair" ? d.canonical.slug : d.slug))).toEqual(["many", "ay", "bee"]); // 5편 → 3편 둘은 slug 순
    expect(deck.map((d) => d.kind)).toEqual(["identity", "identity", "identity"]);
    const m = identity(deck[0]);
    expect(m).toMatchObject({
      name: "Many Papers", s2AuthorId: "111", libraryCount: 5,
      paperTitles: ["P1", "P2", "P3"], morePapers: 2,             // 연도 오름 nulls last(상세 타임라인 순)
      overlap: { k: 3, n: 5, undecidable: false },                 // s-1·s-4 + arXiv 버전 접미 정규화(P3)
      reason: "동명이인 의심",
      s2Url: "https://www.semanticscholar.org/author/111",
      pageHref: "/authors/many",
      snapshotPresent: true,
    });
    // 저자 상세와 같은 함수·같은 입력 — 화면 두 곳의 k/N이 같다.
    expect((await authorDetail(db, "many"))!.overlap).toEqual(m.overlap);
    expect(deck[1]).toMatchObject({ overlap: { k: 0, n: 3, undecidable: true }, reason: null, morePapers: 0 });
    expect(deck[2]).toMatchObject({ overlap: null, s2Url: null, s2AuthorId: null, snapshotPresent: false, paperTitles: ["P1", "bee-x0", "bee-x1"] });
  });

  it("제목 없는 서재 논문은 다른 화면과 같은 \"(제목 없음)\"", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: null }).returning();
    const [a] = await db.insert(authors).values({ name: "N", slug: "n", identityVerdict: "ambiguous", identityCheckedAt: new Date() }).returning();
    await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: 0 });
    await soloPapers(db, a.id, "n", 2);
    expect(identity((await loadAuthorDeck(db))[0]).paperTitles).toEqual(["n-x0", "n-x1", "(제목 없음)"]); // 발행일 없는 논문은 끝(nulls last)
  });

  it("비면 빈 배열", async () => {
    expect(await loadAuthorDeck(await createTestDb())).toEqual([]);
  });
});

describe("loadAuthorDeck — 지금 소속 카드(저자 스펙 §16.4 — 술어 AFFILIATION_AWAITING_USER 한 벌)", () => {
  const checked = new Date("2026-09-01T00:00:00Z");
  const awaiting = (over: Record<string, unknown> = {}) => ({
    affiliationCheck: {
      state: "awaiting", reason: "페이지에서 그 문장을 찾지 못함",
      proposed: { name: "Google", url: "https://noamshazeer.com/", quote: "I returned to Google", asOf: "2024" },
      previous: "OpenAI", retracted: ["OpenAI"], at: "2026-11-16T03:00:00.000Z", ...over,
    },
  });

  it("최신 소속 기록이 사람 차례(awaiting · 닫힘 없음)인 저자만 · 신원 카드 뒤 · 근거(사유·제안·이전 값·시도한 달·지금 값)", async () => {
    const db = await createTestDb();
    const [p1, p2] = await db.insert(papers).values([{ title: "P1" }, { title: "P2" }]).returning();
    const rows = await db.insert(authors).values([
      { name: "Noam", slug: "noam", identityVerdict: "confirmed", identityCheckedAt: checked },
      { name: "Amb", slug: "amb", identityVerdict: "ambiguous", identityCheckedAt: checked },              // 신원 카드(소속 카드 아님)
      { name: "Fixed", slug: "fixed", identityVerdict: "confirmed", identityCheckedAt: checked },        // 뒤에 출처로 확인 — 대기 아님
      { name: "Again", slug: "again", identityVerdict: "confirmed", identityCheckedAt: checked,
        profileRefreshRequestedAt: new Date("2026-11-16T05:00:00Z") },                                    // 다시 찾는 중 — 검증기 차례
      { name: "GaveUp", slug: "gave-up", identityVerdict: "confirmed", identityCheckedAt: checked,
        profileRefreshRequestedAt: new Date("2026-11-16T05:00:00Z"), verifyAttempts: 3 },               // 검증기가 3회 실패 — 다시 사람 차례
      { name: "Closed", slug: "closed", identityVerdict: "confirmed", identityCheckedAt: checked },     // 모름으로 둠
      { name: "Reverted", slug: "reverted", identityVerdict: "confirmed", identityCheckedAt: checked }, // 그 행을 되돌림
    ]).returning();
    const id = Object.fromEntries(rows.map((r) => [r.slug, r.id]));
    await db.insert(paperAuthors).values([{ paperId: p1.id, authorId: id["gave-up"], position: 0 }, { paperId: p2.id, authorId: id["gave-up"], position: 0 }]);
    // 모두 사람에게 물을 만한 저자로(3편 이상) — 술어의 다른 조건만 가르게. gave-up은 2편 → 4편(noam 3편보다 앞).
    for (const r of rows) await soloPapers(db, r.id, r.slug, r.slug === "gave-up" ? 2 : 3);
    await observeAuthorAffiliation(db, {
      authorId: id.noam, raw: "Lab Q", validFrom: "2025-01-01", source: "user", evidence: { revertOf: "x" },
    });
    const at = (iso: string) => new Date(iso);
    const [undo] = await db.insert(authorIdentityRevisions).values({ authorId: id.noam, action: "revert", actor: "user", createdAt: at("2026-11-16T06:00:00Z") }).returning();
    await db.insert(authorIdentityRevisions).values([
      { authorId: id.noam, action: "profile_set", actor: "llm", evidence: awaiting(), createdAt: at("2026-11-16T03:00:00Z") },
      // 사람 행(되돌리기 · 소속 칸 없음)은 상태가 아니다 — 최신 상태 행은 위 awaiting
      { authorId: id.amb, action: "verify", verdict: "ambiguous", actor: "llm", evidence: awaiting(), createdAt: at("2026-11-16T03:00:00Z") },
      { authorId: id.fixed, action: "profile_set", actor: "llm", evidence: awaiting(), createdAt: at("2026-11-15T03:00:00Z") },
      { authorId: id.fixed, action: "profile_set", actor: "user", evidence: { affiliationCheck: { state: "sourced", by: "user", name: "Google", url: "https://g.co/", quote: "at Google", asOf: null, fetchedAt: "x", match: "exact", retracted: [] } }, createdAt: at("2026-11-16T03:00:00Z") },
      { authorId: id.again, action: "profile_set", actor: "llm", evidence: awaiting(), createdAt: at("2026-11-16T03:00:00Z") },
      { authorId: id["gave-up"], action: "profile_set", actor: "llm", evidence: awaiting({ previous: null, proposed: null, reason: "출처가 있는 지금 소속을 찾지 못함" }), createdAt: at("2026-11-16T03:00:00Z") },
      { authorId: id.closed, action: "profile_set", actor: "llm", evidence: awaiting({ closed: { by: "user", choice: "unknown", at: "2026-11-16T04:00:00Z" } }), createdAt: at("2026-11-16T03:00:00Z") },
      { authorId: id.reverted, action: "profile_set", actor: "llm", evidence: awaiting(), revertedById: undo.id, createdAt: at("2026-11-16T03:00:00Z") },
    ]);

    const deck = await loadAuthorDeck(db);
    expect(deck.map((d) => [d.kind, d.kind === "pair" ? d.canonical.slug : d.slug])).toEqual([["identity", "amb"], ["affiliation", "gave-up"], ["affiliation", "noam"]]); // 신원 뒤 · 편수 내림 → slug
    expect(affiliation(deck[2])).toEqual({
      kind: "affiliation", authorId: id.noam, slug: "noam", name: "Noam", pageHref: "/authors/noam", libraryCount: 3,
      current: "Lab Q", reason: "페이지에서 그 문장을 찾지 못함",
      proposed: { name: "Google", url: "https://noamshazeer.com/", quote: "I returned to Google", asOf: "2024" },
      previous: "OpenAI", at: "2026-11-16T03:00:00.000Z", atMonth: "2026년 11월",
    });
    expect(affiliation(deck[1])).toMatchObject({ libraryCount: 4, proposed: null, previous: null, current: null });
  });
});
