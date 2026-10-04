// 인용 검증 프롬프트(2026-10-04 인박스 스펙 §7) — 쌍마다 발췌·매칭 근거·인용하는 논문 제목 ↔ 서재 논문 제목·저자(1저자 + 수)·연도·arXiv·출처.
// 번호는 묶음 안 자리(선별 뒤 판정된 쌍이 빠져도 밀리지 않는다) · 도구 없음 · 전부 빠지면 던진다.
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { authors, citations, paperAuthors, papers, venues } from "@/db/schema";
import { assembleCitationPrompt, buildCitationPrompt, loadCitationPromptRows, type CitationPromptRow } from "@/verify/citation/prompt";
import { createCitationVerifier } from "@/verify/citation/factory";
import { seedPair } from "./citation-fixture";

const row = (over: Partial<CitationPromptRow> = {}): CitationPromptRow => ({
  index: 1, citingTitle: "New LLM", excerpt: "[2] A. Vaswani et al. Attention is all you need. 2017.",
  matchEvidence: { surname: "Vaswani", year: 2017, titleTokensHit: 3, titleTokensTotal: 4 },
  citedTitle: "Attention Is All You Need", citedFirstAuthor: "Ashish Vaswani", citedAuthorCount: 8, citedYear: "2017",
  citedArxivId: "1706.03762", citedVenue: "NeurIPS 2017", ...over,
});

describe("assembleCitationPrompt — 순수 조립", () => {
  it("쌍 블록에 재료 전부 + 규율(same/different/unsure) + JSON 스키마 + 묶음 id", () => {
    const p = assembleCitationPrompt({ batchId: "cite-abcd1234", pairs: [] }, [row(), row({ index: 3, excerpt: null, matchEvidence: null, citedArxivId: null, citedVenue: null, citedFirstAuthor: null })]);
    expect(p).toContain("# 인용 쌍 2건(묶음 cite-abcd1234)");
    expect(p).toContain("[1]\n- 인용하는 논문: \"New LLM\"");
    expect(p).toContain("\"…[2] A. Vaswani et al. Attention is all you need. 2017.…\"");
    expect(p).toContain("1저자 성 Vaswani · 연도 2017 · 제목 단어 3/4 일치");
    expect(p).toContain("\"Attention Is All You Need\" · Ashish Vaswani 외 7명 · 2017년(arXiv 게시 기준) · arXiv 1706.03762 · 출처 NeurIPS 2017");
    // 빠진 재료는 없다고 말한다(지어내지 않는다) · 번호는 묶음 안 자리 그대로
    expect(p).toContain("[3]\n");
    expect(p).toContain("(발췌 없음)");
    expect(p).toContain("매칭 근거: (기록 없음)");
    expect(p).toContain("(저자 미상)");
    for (const v of ["same:", "different:", "unsure:"]) expect(p).toContain(v);
    expect(p).toContain('{"pairs": [{"id": 1, "verdict": "same|different|unsure", "reason": "판정 근거 한 문장"}]}');
  });
});

describe("loadCitationPromptRows · buildCitationPrompt — DB 재독", () => {
  it("서재 서지(1저자·저자 수·연도·arXiv·정본 출처) · 선별 뒤 판정된 쌍은 빠지고 번호는 그대로", async () => {
    const db = await createTestDb();
    const a = await seedPair(db, { citingTitle: "Citing A", citedTitle: "Cited A", signals: { excerpt: "…A…", matchEvidence: { surname: "Lee", year: 2019, titleTokensHit: 2, titleTokensTotal: 3 } } });
    const b = await seedPair(db, { citingTitle: "Citing B", citedTitle: "Cited B" });
    const c = await seedPair(db, { citingTitle: "Citing C", citedTitle: "Cited C" });
    const [v] = await db.insert(venues).values({ slug: "icml", shortName: "ICML", fullName: "International Conference on Machine Learning" }).returning();
    await db.update(papers).set({ arxivId: "1901.00001", venueId: v.id, venueYear: 2019 }).where(eq(papers.id, a.citedId));
    await db.update(papers).set({ venue: "Some Workshop" }).where(eq(papers.id, c.citedId));
    const [x, y] = await db.insert(authors).values([{ name: "Jin Lee", slug: "jin-lee" }, { name: "Kim", slug: "kim" }]).returning();
    await db.insert(paperAuthors).values([{ paperId: a.citedId, authorId: x.id, position: 0 }, { paperId: a.citedId, authorId: y.id, position: 1 }]);
    await db.update(citations).set({ status: "approved" }).where(eq(citations.citingId, b.citingId)); // 선별 뒤 사람이 판정

    const target = { batchId: "cite-x", pairs: [a, b, c] };
    const rows = await loadCitationPromptRows(db, target);
    expect(rows.map((r) => r.index)).toEqual([1, 3]);
    expect(rows[0]).toMatchObject({
      citingTitle: "Citing A", citedTitle: "Cited A", excerpt: "…A…", citedFirstAuthor: "Jin Lee", citedAuthorCount: 2,
      citedYear: "2019", citedArxivId: "1901.00001", citedVenue: "ICML 2019",
      matchEvidence: { surname: "Lee", year: 2019, titleTokensHit: 2, titleTokensTotal: 3 },
    });
    expect(rows[1]).toMatchObject({ citedVenue: "Some Workshop", citedArxivId: null }); // 정본이 없으면 원문 출처 문자열

    const p = await buildCitationPrompt(db, target);
    expect(p).toContain("# 인용 쌍 2건(묶음 cite-x)");
    expect(p).not.toContain("Citing B");
  });

  it("묶음 전부가 빠지면 던진다(빈 프롬프트를 보내지 않는다) · 검증기는 도구 없음", async () => {
    const db = await createTestDb();
    const a = await seedPair(db, { status: "rejected" });
    await expect(buildCitationPrompt(db, { batchId: "cite-y", pairs: [a] })).rejects.toThrow("모두 대기에서 빠졌다");
    expect(createCitationVerifier({ httpCheck: async () => true }).allowedTools).toBeUndefined();
  });
});
