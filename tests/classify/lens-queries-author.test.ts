/**
 * 저자 렌즈 쿼리(lens-queries.ts 말미 — 저자 스펙 §9). authorList = 서재 3편+ 표 재료, authorDetail = 상세 8블록 재료.
 * "서재 보유"는 저장하지 않고 렌더 시 inArray 조인(페이지 = 뷰)이 계약이다 — s2Id·arxivId 양쪽 매칭을 각각 못박는다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authorList, authorDetail } from "@/classify/lens-queries";
import {
  papers, authors, paperAuthors, entitySections, entityRevisions, authorIdentityRevisions, jobRuns,
  type AuthorProfileSnapshot,
} from "@/db/schema";

const snap = (over: Partial<AuthorProfileSnapshot> = {}): AuthorProfileSnapshot => ({
  fetchedAt: "2026-09-07T03:00:00.000Z", hIndex: 74, paperCount: 120, citationCount: 300000, truncated: false,
  topCited: [
    { s2Id: "s2-attn", arxivId: "1706.03762", title: "Attention Is All You Need", year: 2017, venue: "NeurIPS", citationCount: 100000 },
    { s2Id: "s2-out", arxivId: null, title: "Outside Only", year: 2015, venue: null, citationCount: 5000 },
  ],
  recent: [
    { s2Id: "s2-attn", arxivId: "1706.03762", title: "Attention Is All You Need", year: 2017, venue: "NeurIPS", citationCount: 100000 },
    { s2Id: "s2-new", arxivId: "2509.00001", title: "Brand New", year: 2026, venue: null, citationCount: 3 },
  ],
  ...over,
});

// 시드: ilya(서재 3편·스냅샷 있음) · bob(2편 — 임계 미달) · 공저자 관계.
async function seedAuthors(db: TestDb) {
  const [ilya] = await db.insert(authors).values({
    name: "Ilya Sutskever", slug: "ilya-sutskever", s2AuthorId: "1701686", aliases: ["I. Sutskever"],
    hIndex: 74, paperCount: 120, citationCount: 300000, authorFetchedAt: new Date("2026-09-07T03:00:00Z"),
    identityVerdict: "confirmed", identityCheckedAt: new Date("2026-09-08T00:00:00Z"),
    profileSnapshot: snap(), s2Affiliations: ["OpenAI"], currentAffiliation: "SSI",
    links: [{ kind: "homepage", url: "https://ilya.example", reason: "r" }],
  }).returning();
  const [bob] = await db.insert(authors).values({ name: "Bob Two", slug: "bob-two", s2AuthorId: "2" }).returning();
  const [carol] = await db.insert(authors).values({ name: "Carol Co", slug: "carol-co", s2AuthorId: "3" }).returning();

  // 서재: attn(2017, s2Id 일치) · byArxiv(2020, arxivId만 일치 — s2Id는 다른 값) · third(2023)
  const [attn] = await db.insert(papers).values({ title: "Attention Is All You Need", publicationDate: "2017-06-12", s2Id: "s2-attn", arxivId: "1706.03762" }).returning();
  const [byArxiv] = await db.insert(papers).values({ title: "Brand New", publicationDate: "2026-09-01", s2Id: "s2-other", arxivId: "2509.00001" }).returning();
  const [third] = await db.insert(papers).values({ title: "Third Paper", publicationDate: "2023-01-01" }).returning();
  const [bobOnly] = await db.insert(papers).values({ title: "Bob Only", publicationDate: "2021-01-01" }).returning();

  await db.insert(paperAuthors).values([
    { paperId: attn.id, authorId: ilya.id, position: 2, affiliation: "Google Brain" },
    { paperId: attn.id, authorId: carol.id, position: 0, affiliation: "Google" },
    { paperId: attn.id, authorId: bob.id, position: 1 },
    { paperId: byArxiv.id, authorId: ilya.id, position: 0, affiliation: "SSI (paper)" },
    { paperId: third.id, authorId: ilya.id, position: 0 },
    { paperId: bobOnly.id, authorId: bob.id, position: 0 },
  ]);
  return { ilya, bob, carol, attn, byArxiv, third };
}

describe("authorList — 서재 3편+ 저자만, 편수 내림 → 이름 오름", () => {
  it("3편 저자 포함·2편 저자 제외·편수·배지 재료·마지막 llm 검토 시각", async () => {
    const db = await createTestDb();
    const s = await seedAuthors(db);
    await db.insert(entityRevisions).values([
      { entityKind: "author", entityId: s.ilya.id, sectionKey: "definition", action: "create", actor: "llm", after: "x", createdAt: new Date("2026-09-08T01:00:00Z") },
      { entityKind: "author", entityId: s.ilya.id, sectionKey: "usage", action: "no_change", actor: "llm", createdAt: new Date("2026-09-09T01:00:00Z") },
      { entityKind: "author", entityId: s.ilya.id, sectionKey: "definition", action: "user_edit", actor: "user", after: "y", createdAt: new Date("2026-09-10T01:00:00Z") },
    ]);
    const list = await authorList(db);
    expect(list.map((a) => a.slug)).toEqual(["ilya-sutskever"]);
    const ilya = list[0];
    expect(ilya.libraryPaperCount).toBe(3);
    expect(ilya.hIndex).toBe(74);
    expect(ilya.identityVerdict).toBe("confirmed");
    expect(ilya.refreshRequestedAt).toBeNull();
    // 최신 **llm** 행(no_change 포함) — user_edit(09-10)은 제외되고 09-09가 온다.
    expect(ilya.lastReviewedAt?.toISOString()).toBe("2026-09-09T01:00:00.000Z");
  });

  it("동편수는 이름 오름 — 뒤에 삽입된 'Aaron'(3편)이 'Ilya'보다 앞", async () => {
    const db = await createTestDb();
    const s = await seedAuthors(db);
    const [aaron] = await db.insert(authors).values({ name: "Aaron Z", slug: "aaron-z" }).returning();
    await db.insert(paperAuthors).values([
      { paperId: s.attn.id, authorId: aaron.id, position: 3 }, { paperId: s.byArxiv.id, authorId: aaron.id, position: 1 }, { paperId: s.third.id, authorId: aaron.id, position: 1 },
    ]);
    const list = await authorList(db);
    expect(list.map((a) => a.slug)).toEqual(["aaron-z", "ilya-sutskever"]);
  });
});

describe("authorDetail — 8블록 재료", () => {
  it("존재하지 않는 slug는 null", async () => {
    const db = await createTestDb();
    expect(await authorDetail(db, "no-such")).toBeNull();
  });

  it("헤더·서재 논문(연도 오름)·position·affiliation·공저자(자기 제외·slug)·소속 세 갈래", async () => {
    const db = await createTestDb();
    const s = await seedAuthors(db);
    const d = await authorDetail(db, "ilya-sutskever");
    expect(d).not.toBeNull();
    expect(d!.name).toBe("Ilya Sutskever");
    expect(d!.aliases).toEqual(["I. Sutskever"]);
    expect(d!.s2AuthorId).toBe("1701686");
    expect(d!.currentAffiliation).toBe("SSI");
    expect(d!.s2Affiliations).toEqual(["OpenAI"]);
    // 논문 칸: 최신 논문(2026 Brand New)의 paper_authors.affiliation(그 논문 첫 쪽에 적힌 첫 소속 — 기관 스펙 §15.1)
    expect(d!.latestPaperAffiliation).toBe("SSI (paper)");
    expect(d!.libraryPapers.map((p) => p.title)).toEqual(["Attention Is All You Need", "Third Paper", "Brand New"]);
    const attn = d!.libraryPapers[0];
    expect(attn.position).toBe(2);
    expect(attn.authorCount).toBe(3);
    expect(attn.affiliation).toBe("Google Brain");
    // 공저자: position 순, 자기 자신 제외, slug 동반(→ /authors/[slug] 칩)
    expect(attn.coauthors.map((c) => c.slug)).toEqual(["carol-co", "bob-two"]);
    expect(d!.libraryPapers[1].coauthors).toEqual([]);
    expect(s.ilya.id).toBe(d!.authorId);
  });

  it("서재 밖 논문 — '서재 보유'는 렌더 시 조인: s2Id 일치·arxivId만 일치 둘 다 보유, 겹침 논문은 양쪽 마커", async () => {
    const db = await createTestDb();
    const s = await seedAuthors(db);
    const d = await authorDetail(db, "ilya-sutskever");
    expect(d!.outside).not.toBeNull();
    const top = d!.outside!.topCited;
    const byS2 = top.find((r) => r.s2Id === "s2-attn")!;
    expect(byS2.inLibraryPaperId).toBe(s.attn.id);
    expect(byS2.inTopCited).toBe(true);
    expect(byS2.inRecent).toBe(true); // 양쪽 표시 + "상위·최근" 마커 재료(결정 4)
    const outOnly = top.find((r) => r.s2Id === "s2-out")!;
    expect(outOnly.inLibraryPaperId).toBeNull();
    expect(outOnly.inRecent).toBe(false);
    const rec = d!.outside!.recent;
    const byArxiv = rec.find((r) => r.s2Id === "s2-new")!;
    expect(byArxiv.inLibraryPaperId).toBe(s.byArxiv.id); // s2Id는 불일치(s2-other) — arxivId로 보유 판정
    // 겹침 k/N(computeOverlap — 검증기와 같은 함수): 서재 3편 중 2편이 스냅샷에 등장
    expect(d!.overlap).toEqual({ k: 2, n: 3, undecidable: false });
  });

  it("스냅샷 없음 → outside·overlap null(교정 직후 재수확 대기 상태)", async () => {
    const db = await createTestDb();
    const s = await seedAuthors(db);
    await db.update(authors).set({ profileSnapshot: null }).where(eq(authors.id, s.ilya.id));
    const d = await authorDetail(db, "ilya-sutskever");
    expect(d!.outside).toBeNull();
    expect(d!.overlap).toBeNull();
  });

  it("정체성 원장 최신순 + 실행 중 감지(열린 verify.author 행 = 단위 진행 중 — 판정 R38)", async () => {
    const db = await createTestDb();
    const s = await seedAuthors(db);
    await db.insert(authorIdentityRevisions).values([
      { authorId: s.ilya.id, action: "verify", verdict: "confirmed", actor: "llm", reason: "첫 검증", createdAt: new Date("2026-09-08T00:00:00Z") },
      { authorId: s.ilya.id, action: "profile_set", actor: "llm", reason: "links 1", createdAt: new Date("2026-09-08T00:00:01Z") },
    ]);
    const requestedAt = new Date("2026-09-11T00:00:00Z");
    await db.update(authors).set({ profileRefreshRequestedAt: requestedAt }).where(eq(authors.id, s.ilya.id));
    // 닫힌 verify.author 행(단위가 끝났다) → false
    await db.insert(jobRuns).values({ job: "verify.author", status: "ok", startedAt: new Date("2026-09-10T23:00:00Z"), finishedAt: new Date("2026-09-10T23:05:00Z") });
    let d = await authorDetail(db, "ilya-sutskever");
    expect(d!.identityRevisions.map((r) => r.action)).toEqual(["profile_set", "verify"]);
    expect(d!.runnerActiveSinceRequest).toBe(false);
    // 구 이름 "notes" 미완 행(은퇴 뒤 생기지 않는다)·다른 kind(verify.institution) 미완 행은 세지 않는다
    await db.insert(jobRuns).values([
      { job: "notes", status: "ok", startedAt: new Date("2026-09-11T00:10:00Z"), finishedAt: null },
      { job: "verify.institution", status: "ok", startedAt: new Date("2026-09-11T00:20:00Z"), finishedAt: null },
    ]);
    expect((await authorDetail(db, "ilya-sutskever"))!.runnerActiveSinceRequest).toBe(false);
    // 열린 verify.author 버킷 행 → true. 데몬은 단위 시작 때 그 시간 버킷 행을 열고(finished_at null) 끝날 때 닫는다
    // (Task 7 recordUnitStart/recordUnitEnd). 버킷은 시간당 1행이라 시작 시각이 요청보다 앞서도(같은 시간의 앞선 단위) 진행 중이다.
    await db.insert(jobRuns).values({ job: "verify.author", status: "ok", startedAt: new Date("2026-09-10T23:30:00Z"), finishedAt: null });
    d = await authorDetail(db, "ilya-sutskever");
    expect(d!.runnerActiveSinceRequest).toBe(true);
  });

  it("절: definition이 있으면 description=curated·sections 동반, 같은 id의 method 절은 새지 않는다", async () => {
    const db = await createTestDb();
    const s = await seedAuthors(db);
    await db.insert(entitySections).values({ entityKind: "method", entityId: s.ilya.id, sectionKey: "definition", text: "개념 절(저자가 읽으면 안 됨)", actor: "llm" });
    let d = await authorDetail(db, "ilya-sutskever");
    expect(d!.description).toEqual({ text: null, source: null });
    await db.insert(entitySections).values({ entityKind: "author", entityId: s.ilya.id, sectionKey: "definition", text: "OpenAI 공동창업자.", actor: "llm" });
    d = await authorDetail(db, "ilya-sutskever");
    expect(d!.description).toEqual({ text: "OpenAI 공동창업자.", source: "curated" });
    expect(d!.sections.definition?.text).toBe("OpenAI 공동창업자.");
  });
});
