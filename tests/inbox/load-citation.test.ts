/**
 * 인용 확인 흐름 로더(src/inbox/load-citation.ts) — 술어는 src/citations/awaiting.ts 한 벌(수·/status 미판정 수와 같은 상수).
 *   ① 신원(pending 중 사람 차례 — 인용 검증 잡이 켜져 있으면 LLM이 끝내지 못한 것만, 스펙 §7) 먼저, 뒤에 중요도(auto ∧ needsLlm ∧ 구 judge 판정 없음) ② 그 밖(판정됨·규칙 확정 auto·judge 이력)은 빠진다
 *   ③ 질문 안 순서 = 인용하는 논문 제목 → 인용된 논문 제목 ④ 피인용 서지(1저자·저자 수·연도·arXiv)·멘션(최대 3) 동봉
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { authors, citationMentions, citations, paperAuthors, papers } from "@/db/schema";
import {
  CITATION_LLM_HREF, CITATION_LLM_TURN_HREF, citationLlmLabel, citationLlmTurnLabel, countCitationAwaitingLlm, countCitationLlmRecent,
  loadCitationDeck, loadCitationLlmDeck, parseCitationScope,
} from "@/inbox/load-citation";
import { saveJobPolicy } from "@/jobs/policy";

describe("loadCitationDeck", () => {
  it("신원 먼저·중요도 뒤, 대상 밖 행은 빠지고, 서지·멘션을 싣는다", async () => {
    const db = await createTestDb();
    const [zz, aa, cited, other] = await db.insert(papers).values([
      { title: "Zeta citing", publicationDate: "2023-01" },
      { title: "Alpha citing", publicationDate: "2023-02" },
      { title: "Cited Work", publicationDate: "2019-05", arxivId: "1905.00001" },
      { title: "Other Cited", publicationDate: "2018-01" },
    ]).returning();
    const [au1, au2] = await db.insert(authors).values([{ name: "Ada Lovelace", slug: "ada" }, { name: "Alan Turing", slug: "alan" }]).returning();
    await db.insert(paperAuthors).values([
      { paperId: cited.id, authorId: au1.id, position: 0 },
      { paperId: cited.id, authorId: au2.id, position: 1 },
    ]);
    const row = (citingId: string, citedId: string, status: "pending" | "auto" | "approved", signals: Record<string, unknown> = {}) =>
      ({ citingId, citedId, status, signals, origin: "local" as const, tier: "nominal" as const });
    const unsure = { identityLlm: { verdict: "unsure", reason: "발췌 잘림", attempts: 1 } };
    await db.insert(citations).values([
      row(zz.id, other.id, "auto", { needsLlm: true }),                         // 중요도
      row(zz.id, cited.id, "pending", { excerpt: "…Lovelace…", ...unsure }),    // 신원(LLM이 못 정함 — 사람 차례)
      row(aa.id, cited.id, "pending", { identityLlm: { attempts: 3 } }),        // 신원(시도 소진 — 사람 차례, 제목 순 앞)
      row(other.id, zz.id, "pending"),                                          // LLM 차례(아직 안 봄) — 제외
      row(aa.id, other.id, "auto", { needsLlm: true, llmJudged: true }),        // 구 judge 이력 — 제외
      row(other.id, cited.id, "auto"),                                          // 규칙 확정 — 제외
      row(cited.id, other.id, "approved"),                                      // 판정됨 — 제외
    ]);
    await db.insert(citationMentions).values([1, 2, 3, 4].map((ord) => ({ citingId: zz.id, citedId: other.id, ord, sentence: `s${ord}`, section: "intro" })));

    const deck = await loadCitationDeck(db);
    expect(deck.map((d) => [d.kind, d.citingTitle, d.citedTitle])).toEqual([
      ["identity", "Alpha citing", "Cited Work"],
      ["identity", "Zeta citing", "Cited Work"],
      ["importance", "Zeta citing", "Other Cited"],
    ]);
    expect(deck[1]).toMatchObject({
      citedFirstAuthor: "Ada Lovelace", citedAuthorCount: 2, citedYear: "2019", citedArxivId: "1905.00001",
      signals: { excerpt: "…Lovelace…", identityLlm: { verdict: "unsure", reason: "발췌 잘림" } },
    });
    expect(deck[2].mentions).toEqual(["s1", "s2", "s3"]);

    // 인용 검증 잡을 끄면 LLM 차례였던 쌍도 사람 차례(pending 전부 — 스펙 §7)
    await saveJobPolicy(db, "verify.citation", { enabled: false });
    expect((await loadCitationDeck(db)).filter((d) => d.kind === "identity")).toHaveLength(3);
  });

  it("비면 빈 배열", async () => {
    expect(await loadCitationDeck(await createTestDb())).toEqual([]);
  });
});

describe("countCitationAwaitingLlm — 인용 흐름 아래 '기계 차례' 줄(데몬이 멈춰도 LLM이 안 본 쌍이 보이게 — 리뷰 4)", () => {
  it("LLM이 아직 안 본 pending 쌍 수(사람 차례·판정됨은 빼고) · 잡이 꺼지면 0(그 쌍들은 덱에 사람 차례로 선다) · 문구·목적지", async () => {
    const db = await createTestDb();
    const [a, b, c] = await db.insert(papers).values([
      { title: "A", publicationDate: "2023-01" }, { title: "B", publicationDate: "2023-01" }, { title: "C", publicationDate: "2019-01" },
    ]).returning();
    const base = { origin: "local" as const, tier: "nominal" as const };
    await db.insert(citations).values([
      { ...base, citingId: a.id, citedId: c.id, status: "pending", signals: {} },                                    // 기계 차례
      { ...base, citingId: b.id, citedId: c.id, status: "pending", signals: { identityLlm: { attempts: 1 } } },      // 기계 차례(시도 1)
      { ...base, citingId: a.id, citedId: b.id, status: "pending", signals: { identityLlm: { verdict: "unsure" } } }, // 사람 차례
      { ...base, citingId: b.id, citedId: a.id, status: "approved", signals: {} },
    ]);
    expect(await countCitationAwaitingLlm(db)).toBe(2);
    await saveJobPolicy(db, "verify.citation", { enabled: false });
    expect(await countCitationAwaitingLlm(db)).toBe(0);
    expect((await loadCitationDeck(db)).filter((d) => d.kind === "identity")).toHaveLength(3);
    expect(citationLlmTurnLabel(2)).toBe("LLM 확인 차례 2쌍 — 인용 검증 잡이 처리합니다");
    expect(CITATION_LLM_TURN_HREF).toBe("/status/jobs");
  });
});

describe("loadCitationLlmDeck · countCitationLlmRecent — ?scope=llm 선택 목록(스펙 §7)", () => {
  it("LLM이 최근 30일에 승인·거절한 쌍만(최근 판정 먼저) · 사람 판정·30일 지난 것·되돌린 것(pending)은 빠진다 · 수와 목록이 같은 술어", async () => {
    const db = await createTestDb();
    const [c1, c2, c3, d] = await db.insert(papers).values([
      { title: "C1", publicationDate: "2023-01" }, { title: "C2", publicationDate: "2023-01" }, { title: "C3", publicationDate: "2023-01" },
      { title: "D", publicationDate: "2019-01" },
    ]).returning();
    const NOW = new Date("2026-10-04T00:00:00Z");
    const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
    const llm = (verdict: string) => ({ decidedBy: "llm", identityLlm: { verdict, reason: `${verdict} 사유` } });
    const base = { origin: "local" as const, tier: "nominal" as const };
    await db.insert(citations).values([
      { ...base, citingId: c1.id, citedId: d.id, status: "approved", decidedAt: daysAgo(3), signals: llm("same") },
      { ...base, citingId: c2.id, citedId: d.id, status: "rejected", decidedAt: daysAgo(1), signals: llm("different") },
      { ...base, citingId: c3.id, citedId: d.id, status: "approved", decidedAt: daysAgo(40), signals: llm("same") }, // 30일 밖
      { ...base, citingId: d.id, citedId: c1.id, status: "approved", decidedAt: daysAgo(1), signals: {} },            // 사람 판정
      { ...base, citingId: d.id, citedId: c2.id, status: "pending", signals: { identityLlm: { verdict: "same", overruled: true } } }, // 되돌림
    ]);
    const deck = await loadCitationLlmDeck(db, NOW);
    expect(deck.map((x) => [x.kind, x.citingTitle, x.signals.identityLlm?.verdict])).toEqual([
      ["llm", "C2", "different"], ["llm", "C1", "same"],
    ]);
    expect(await countCitationLlmRecent(db, NOW)).toBe(2);
    expect(citationLlmLabel(2)).toBe("LLM이 확인한 인용 2건(최근 30일) — 살펴보기");
    expect(parseCitationScope("llm")).toBe("llm");
    expect(parseCitationScope("arxiv")).toBe("pending");
    expect(parseCitationScope(null)).toBe("pending");
    expect(CITATION_LLM_HREF).toBe("/inbox?stream=citation&scope=llm");
  });
});
