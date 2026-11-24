/**
 * 인박스 남은 수(2026-10-04 인박스 스펙 §2 "대기 술어" · H6 · H8) — 여섯 술어 한 벌.
 *   repair = 여정 큐 remaining · author = identity_verdict 'ambiguous' ∧ identity_checked_at NOT NULL · alias = 미귀속 ∧ pending ∧ 시도 ≥ 상한 ·
 *   citation = pending 중 사람 차례(인용 검증 잡 켜짐/꺼짐 — 스펙 §7) · venue = 출처 확정 덱의 unlinked와 같은 집합(mapStatus=active 포함) · concept = listProposals.
 *   기계가 끝낸 것(기관 아님 판정)·아직 기계 몫(상한 전 pending)·선택 사항(arXiv 전용)은 세지 않는다.
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { loadInboxCounts, inboxTotal, type InboxCounts } from "@/inbox/counts";
import { loadAuthorDeck } from "@/inbox/load-author";
import { loadVenueConfirmDeck } from "@/ops/venue-confirm";
import { listProposals } from "@/curate/proposals";
import { loadJourneyQueue } from "@/journey/queue";
import { saveJobPolicy } from "@/jobs/policy";
import {
  authorIdentityRevisions, authors, citations, institutionAliases, institutions, methodRevisions, methods, paperAuthors, papers, INSTITUTION_VERIFY_MAX_ATTEMPTS,
} from "@/db/schema";

/** 사람에게 물을 만한 저자(src/authors/worth-asking.ts — 팀 보고서를 뺀 서재 논문 3편 이상) — 그 저자 혼자 쓴 서재 논문 n편. */
async function libraryPapers(db: TestDb, authorIds: string[], n = 3): Promise<void> {
  for (const authorId of authorIds) {
    for (let i = 0; i < n; i++) {
      const [p] = await db.insert(papers).values({ title: `${authorId}-${i}`, status: "ready" }).returning({ id: papers.id });
      await db.insert(paperAuthors).values({ paperId: p.id, authorId, position: 0 });
    }
  }
}

const P1 = "11111111-1111-1111-1111-111111111111";
const P2 = "22222222-2222-2222-2222-222222222222";
const P3 = "33333333-3333-3333-3333-333333333333";
const P4 = "44444444-4444-4444-4444-444444444444";
const P5 = "55555555-5555-5555-5555-555555555555";

describe("loadInboxCounts", () => {
  it("빈 서재 — 여섯 흐름 모두 0", async () => {
    const db = await createTestDb();
    expect(await loadInboxCounts(db)).toEqual({ repair: 0, author: 0, alias: 0, citation: 0, venue: 0, concept: 0 });
  });

  it("author — ambiguous ∧ checked만(확정·교정·되돌림·미검증·재검증 대기는 아니다) · 카드 로더와 같은 집합", async () => {
    const db = await createTestDb();
    const checked = new Date("2026-09-01T00:00:00Z");
    const rows = await db.insert(authors).values([
      { name: "A", slug: "a", identityVerdict: "ambiguous", identityCheckedAt: checked },
      { name: "B", slug: "b", identityVerdict: "ambiguous", identityCheckedAt: checked },
      { name: "G", slug: "g", identityVerdict: "ambiguous" }, // 재검증 요청됨(checked null) — 검증기 차례
      { name: "C", slug: "c", identityVerdict: "confirmed" },
      { name: "D", slug: "d", identityVerdict: "corrected" },
      { name: "E", slug: "e", identityVerdict: "reverted" },
      { name: "F", slug: "f" },
      { name: "H", slug: "h", identityVerdict: "ambiguous", identityCheckedAt: checked }, // 서재 논문 2편 — 사람에게 묻지 않는다(worth-asking)
    ]).returning();
    await libraryPapers(db, rows.slice(0, 7).map((r) => r.id));
    await libraryPapers(db, [rows[7].id], 2);
    expect((await loadInboxCounts(db)).author).toBe(2);
    expect((await loadAuthorDeck(db)).map((d) => (d.kind === "pair" ? d.canonical.slug : d.slug))).toEqual(["a", "b"]); // 술어 한 벌(AMBIGUOUS_AWAITING_USER)
  });

  it("author — 지금 소속 사람 차례도 센다(AFFILIATION_AWAITING_USER — 신원 술어와 겹치지 않는다) · 수 = 카드 수", async () => {
    const db = await createTestDb();
    const checked = new Date("2026-09-01T00:00:00Z");
    const [amb, aff, both, done] = await db.insert(authors).values([
      { name: "Amb", slug: "amb", identityVerdict: "ambiguous", identityCheckedAt: checked },
      { name: "Aff", slug: "aff", identityVerdict: "confirmed", identityCheckedAt: checked },
      { name: "Both", slug: "both", identityVerdict: "ambiguous", identityCheckedAt: checked }, // 모호 + 소속 기록 — 신원 카드 하나만
      { name: "Done", slug: "done", identityVerdict: "confirmed", identityCheckedAt: checked }, // 소속 sourced — 대기 아님
    ]).returning();
    await libraryPapers(db, [amb.id, aff.id, both.id, done.id]);
    const check = (state: string) => ({ affiliationCheck: { state, reason: "r", proposed: null, previous: "X", retracted: [], at: "2026-11-16T00:00:00.000Z" } });
    await db.insert(authorIdentityRevisions).values([
      { authorId: aff.id, action: "profile_set", actor: "llm", evidence: check("awaiting") },
      { authorId: both.id, action: "profile_set", actor: "llm", evidence: check("awaiting") },
      { authorId: done.id, action: "profile_set", actor: "llm", evidence: { affiliationCheck: { state: "sourced", by: "llm", name: "X", url: "https://x.org/", quote: "at X", asOf: null, fetchedAt: "t", match: "exact", retracted: [] } } },
    ]);
    const counts = await loadInboxCounts(db);
    const deck = await loadAuthorDeck(db);
    expect(counts.author).toBe(3);
    expect(counts.author).toBe(deck.length);
    expect(deck.map((d) => [d.kind, d.kind === "pair" ? d.canonical.authorId : d.authorId])).toEqual([["identity", amb.id], ["identity", both.id], ["affiliation", aff.id]]);
  });

  it("alias — 자동 처리가 포기한 표기만(상한 전 pending·기관 아님 판정·접힌 표기는 아니다 — H6)", async () => {
    const db = await createTestDb();
    const [inst] = await db.insert(institutions).values({ slug: "mit", name: "MIT" }).returning();
    const MAX = INSTITUTION_VERIFY_MAX_ATTEMPTS;
    await db.insert(institutionAliases).values([
      { raw: "gave up", source: "pending", layer: "author_affiliation", verifyAttempts: MAX },
      { raw: "gave up harder", source: "pending", layer: "paper_org", verifyAttempts: MAX + 2 },
      { raw: "still trying", source: "pending", layer: "author_affiliation", verifyAttempts: MAX - 1 },
      { raw: "not an institution", source: "llm", layer: "author_affiliation", verifyAttempts: MAX },
      { raw: "manual skip", source: "manual", layer: "author_affiliation", verifyAttempts: MAX },
      { raw: "MIT", source: "rule", layer: "author_affiliation", institutionId: inst.id },
      { raw: "ghost", source: "pending", layer: "author_affiliation", verifyAttempts: MAX }, // 지금 어디에도 없는 옛 표기 — 사람에게도 묻지 않는다
    ]);
    // 포기한 두 표기는 지금 쓰이는 표기다(현 소속·논문 기관 값) — 등장이 없으면 대기가 아니다(aliasesAwaitingUser · §15.6).
    await db.insert(authors).values({ name: "G", slug: "g", currentAffiliation: "gave up" });
    await db.insert(papers).values({ id: P1, title: "O", status: "ready", org: "gave up harder" });
    expect((await loadInboxCounts(db)).alias).toBe(2);
  });

  it("citation — pending 중 사람 차례(스펙 §7): 인용 검증 잡이 켜져 있으면 LLM이 못 정함·시도 소진·되돌림만, 꺼져 있으면 pending 전부(auto·approved·rejected는 아니다)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: P1, title: "1", status: "ready" }, { id: P2, title: "2", status: "ready" },
      { id: P3, title: "3", status: "ready" }, { id: P4, title: "4", status: "ready" }, { id: P5, title: "5", status: "ready" },
    ]);
    await db.insert(citations).values([
      { citingId: P2, citedId: P1, status: "pending", origin: "local" }, // LLM 차례(아직 안 봄)
      { citingId: P3, citedId: P1, status: "pending", origin: "local", signals: { identityLlm: { verdict: "unsure", reason: "r" } } },
      { citingId: P3, citedId: P2, status: "pending", origin: "local", signals: { identityLlm: { attempts: 3 } } },
      { citingId: P5, citedId: P1, status: "pending", origin: "local", signals: { identityLlm: { verdict: "same", overruled: true } } },
      { citingId: P4, citedId: P1, status: "auto", origin: "local", signals: { needsLlm: true } }, // 중요도 카드 — 수 밖
      { citingId: P4, citedId: P2, status: "approved", origin: "local" },
      { citingId: P4, citedId: P3, status: "rejected", origin: "local" },
    ]);
    expect((await loadInboxCounts(db)).citation).toBe(3); // 잡 기본값 켜짐 — LLM 차례 1건은 세지 않는다(H6)
    await saveJobPolicy(db, "verify.citation", { enabled: false });
    expect((await loadInboxCounts(db)).citation).toBe(4); // 꺼지면 pending 전부(LLM 잡 이전과 같은 동작)
  });

  it("venue — 출처 확정 덱의 unlinked와 같은 집합(지도 위·유의미 문자열·정본 미연결). arXiv 전용·지도 밖은 세지 않는다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: P1, title: "후보", venue: "ICML", status: "ready", mapStatus: "active" },
      { id: P2, title: "후보 2", venue: "Nature Machine Intelligence", status: "ready", mapStatus: "active" },
      { id: P3, title: "arXiv 전용", venue: "arXiv.org", status: "ready", mapStatus: "active" }, // 선택 목록(H6)
      { id: P4, title: "도착 라운지", venue: "NeurIPS", status: "ready", mapStatus: "pending_entry" }, // 지도 밖 — 덱에도 없다
      { id: P5, title: "보관", venue: "ACL", status: "ready", mapStatus: "shelved" },
    ]);
    await saveJobPolicy(db, "verify.venue", { enabled: false }); // 출처 검증 잡이 꺼져 있으면 미연결 후보 전부가 사람 대기(LLM 잡 이전 동작)
    const counts = await loadInboxCounts(db);
    const deck = await loadVenueConfirmDeck(db);
    expect(counts.venue).toBe(2);
    expect(counts.venue).toBe(deck.unlinked.length); // 수와 덱이 같은 함수(loadVenueGap)
    expect(deck.unpublished.map((r) => r.paperId)).toEqual([P3]);
  });

  it("venue — 출처 검증 잡이 켜져 있으면(기본) 미연결 후보 중 사람 차례만(스펙 §7): LLM이 답함·시도 소진·사람이 LLM 지정을 뒤집음 · 안 본 것은 LLM 차례", async () => {
    const db = await createTestDb();
    const seen = new Date("2026-10-01T00:00:00Z");
    await db.insert(papers).values([
      { id: P1, title: "안 봄", venue: "ICML", status: "ready", mapStatus: "active" }, // LLM 차례 — 세지 않는다(H6)
      { id: P2, title: "못 정함", venue: "ICML", status: "ready", mapStatus: "active", venueCheckedAt: seen, venueCheck: { verdict: "unsure", reason: "r" } },
      { id: P3, title: "시도 소진", venue: "ICML", status: "ready", mapStatus: "active", venueVerifyAttempts: 3 },
      { id: P4, title: "되돌림", venue: "ICML", status: "ready", mapStatus: "active", venueCheckedAt: seen, venueCheck: { verdict: "assigned", reason: "r", overruled: true } },
      { id: P5, title: "arXiv 전용 — 안 봄", venue: "arXiv", status: "ready", mapStatus: "active" }, // 선택 목록 — 어느 쪽 대기도 아니다
    ]);
    const deck = await loadVenueConfirmDeck(db);
    expect((await loadInboxCounts(db)).venue).toBe(3);
    expect(deck.unlinked.map((r) => r.title).sort()).toEqual(["되돌림", "못 정함", "시도 소진"].sort());
  });

  it("concept — listProposals와 같은 셈(묵은 제안·무시한 제안은 빠진다)", async () => {
    const db = await createTestDb();
    const [live] = await db.insert(methods).values({ name: "Live", slug: "live" }).returning();
    const [gone] = await db.insert(methods).values({ name: "Gone", slug: "gone", status: "discarded" }).returning();
    await db.insert(methodRevisions).values([
      { methodId: live.id, action: "discard", status: "proposed", actor: "llm", after: {}, reason: "r" },
      { methodId: live.id, action: "split", status: "proposed", actor: "llm", after: {}, reason: "r" },
      { methodId: gone.id, action: "discard", status: "proposed", actor: "llm", after: {}, reason: "r" },
      { methodId: live.id, action: "split", status: "dismissed", actor: "llm", after: {}, reason: "r" },
    ]);
    const counts = await loadInboxCounts(db);
    expect(counts.concept).toBe(2);
    expect(counts.concept).toBe((await listProposals(db)).length);
  });

  it("repair — 여정 큐에 남은 논문 수(카드 수가 아니다)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: P1, title: "PDF 없음", status: "ready" }, // repair
      { id: P2, title: "실패", status: "failed", pdfPath: "/b.pdf" }, // repair
      { id: P3, title: "메타 미확인", status: "ready", pdfPath: "/c.pdf", metaSource: "title_match" }, // confirm_meta
      { id: P4, title: "끝", status: "ready", pdfPath: "/d.pdf", metaSource: "arxiv_id" }, // done
    ]);
    const counts = await loadInboxCounts(db);
    expect(counts.repair).toBe(3);
    expect(counts.repair).toBe((await loadJourneyQueue(db)).remaining);
  });
});

describe("inboxTotal", () => {
  it("여섯 흐름의 합 = 내비 뱃지(흐름을 빼고 더하지 않는다 — H8)", () => {
    const c: InboxCounts = { repair: 1, author: 18, alias: 2, citation: 29, venue: 3, concept: 4 };
    expect(inboxTotal(c)).toBe(57);
    expect(inboxTotal({ repair: 0, author: 0, alias: 0, citation: 0, venue: 0, concept: 0 })).toBe(0);
    expect(inboxTotal({ repair: 0, author: 0, alias: 0, citation: 0, venue: 7, concept: 0 })).toBe(7); // 출처도 센다(구 뱃지는 뺐다)
  });
});
