/**
 * 인용 확인 흐름 로더(src/inbox/load-citation.ts) — 술어는 src/citations/awaiting.ts 한 벌(수·/status 미판정 수와 같은 상수).
 *   ① 신원(pending) 먼저, 뒤에 중요도(auto ∧ needsLlm ∧ 구 judge 판정 없음) ② 그 밖(판정됨·규칙 확정 auto·judge 이력)은 빠진다
 *   ③ 질문 안 순서 = 인용하는 논문 제목 → 인용된 논문 제목 ④ 피인용 서지(1저자·저자 수·연도·arXiv)·멘션(최대 3) 동봉
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { authors, citationMentions, citations, paperAuthors, papers } from "@/db/schema";
import { loadCitationDeck } from "@/inbox/load-citation";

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
    await db.insert(citations).values([
      row(zz.id, other.id, "auto", { needsLlm: true }),                         // 중요도
      row(zz.id, cited.id, "pending", { excerpt: "…Lovelace…" }),               // 신원
      row(aa.id, cited.id, "pending"),                                          // 신원(제목 순 앞)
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
      signals: { excerpt: "…Lovelace…" },
    });
    expect(deck[2].mentions).toEqual(["s1", "s2", "s3"]);
  });

  it("비면 빈 배열", async () => {
    expect(await loadCitationDeck(await createTestDb())).toEqual([]);
  });
});
