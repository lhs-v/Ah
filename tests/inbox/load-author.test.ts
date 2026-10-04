/**
 * 저자 신원 흐름 로더(src/inbox/load-author.ts) — 스펙 §2 author 행.
 *   ① ambiguous ∧ checked만(재검증 대기 제외 — counts와 같은 술어) ② 서재 편수 내림 → slug ③ 겹침 = 저자 상세(authorDetail)와 같은 computeOverlap·같은 입력 — 두 값이 같다
 *   ④ 제목 최대 3 + 나머지 수(상세 타임라인 순) ⑤ 최신 원장 사유 · S2 프로필 URL · 저자 페이지 주소 · 스냅샷 없으면 겹침 null
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { authorIdentityRevisions, authors, paperAuthors, papers, type AuthorProfileSnapshot } from "@/db/schema";
import { loadAuthorDeck } from "@/inbox/load-author";
import { authorDetail } from "@/classify/lens-queries";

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
    await db.insert(authorIdentityRevisions).values([
      { authorId: many.id, action: "verify", verdict: "confirmed", reason: "옛 사유", actor: "llm", createdAt: new Date("2026-09-01T00:00:00Z") },
      { authorId: many.id, action: "verify", verdict: "ambiguous", reason: "동명이인 의심", actor: "llm", createdAt: new Date("2026-09-20T00:00:00Z") },
      // 사람 행(되돌리기·지정)이 더 최신이어도 근거 사유는 검증기 행의 것이다.
      { authorId: many.id, action: "revert", verdict: null, reason: "사용자 되돌리기 #x", actor: "user", createdAt: new Date("2026-09-25T00:00:00Z") },
    ]);

    const deck = await loadAuthorDeck(db);
    expect(deck.map((d) => d.slug)).toEqual(["many", "ay", "bee"]); // 5편 → 1편 둘은 slug 순
    const m = deck[0];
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
    expect(deck[1]).toMatchObject({ overlap: { k: 0, n: 1, undecidable: true }, reason: null, morePapers: 0 });
    expect(deck[2]).toMatchObject({ overlap: null, s2Url: null, s2AuthorId: null, snapshotPresent: false, paperTitles: ["P1"] });
  });

  it("제목 없는 서재 논문은 다른 화면과 같은 \"(제목 없음)\"", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: null }).returning();
    const [a] = await db.insert(authors).values({ name: "N", slug: "n", identityVerdict: "ambiguous", identityCheckedAt: new Date() }).returning();
    await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: 0 });
    expect((await loadAuthorDeck(db))[0].paperTitles).toEqual(["(제목 없음)"]);
  });

  it("비면 빈 배열", async () => {
    expect(await loadAuthorDeck(await createTestDb())).toEqual([]);
  });
});
