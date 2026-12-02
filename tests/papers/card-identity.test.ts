/**
 * 지도 논문 카드의 정체(src/papers/card-identity.ts · 지도 UX 스펙 §15 — 2026-11-26 사용자 "논문 요약·어떤 기관·어떤 저자인지를 UX 해치지 않고
 * 파편화하지 않으면서"). 재료는 이미 있는 한 규칙뿐: 요약 = 노트 리드 요약 첫 문단(홈 스포트라이트 summaryLeadsOf와 같은 셈) → S2 TL;DR → 초록 ·
 * 저자 = 저자 순서 앞 CARD_AUTHORS_SHOWN명 + 전체 수 · 기관 = institutions/display.ts 한 줄(names·slugs).
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { paperInstitutions, paperNotes, papers } from "@/db/schema";
import { eq } from "drizzle-orm";
import { SUMMARY_KEY } from "@/notes/types";
import { CARD_AUTHORS_ALL, loadPaperCardIdentity, paperTeaserOf } from "@/papers/card-identity";
import { linkAuthor, seedAuthorRow, seedInstitution, seedPaper } from "../institutions/fixture";

describe("paperTeaserOf — 요약 한 사슬", () => {
  it("노트 리드 요약 → TL;DR → 초록 · 공백만 있는 값은 없는 것 · 줄바꿈·연속 공백은 한 칸", () => {
    expect(paperTeaserOf({ noteLead: "노트 요약이다.", tldr: "A tldr.", abstract: "An abstract." })).toEqual({ text: "노트 요약이다.", source: "note" });
    expect(paperTeaserOf({ noteLead: null, tldr: "A tldr.", abstract: "An abstract." })).toEqual({ text: "A tldr.", source: "tldr" });
    expect(paperTeaserOf({ noteLead: "  ", tldr: "", abstract: "Line one.\n\n  Line   two." })).toEqual({ text: "Line one. Line two.", source: "abstract" });
    expect(paperTeaserOf({ noteLead: null, tldr: null, abstract: null })).toBeNull();
  });
});

describe("loadPaperCardIdentity — DB", () => {
  it("저자 = 넷 이상이면 앞 2명 + 끝 저자(문헌 도구·S2 관례 — 끝 저자는 분야에 따라 책임 저자) + 전체 수 · 기관 한 줄(접은 이름·slug) · 요약 = 노트 리드 요약 첫 문단(평문) · 없는 논문은 null", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "GPT-3" });
    await db.update(papers).set({ tldr: "S2 tldr.", abstract: "Abstract." }).where(eq(papers.id, p));
    const names = ["Tom B. Brown", "Benjamin Mann", "Nick Ryder", "Melanie Subbiah", "Jared Kaplan"];
    for (const [i, n] of names.entries()) await linkAuthor(db, p, await seedAuthorRow(db, `a${i}`, { name: n }), i, null);
    const openai = await seedInstitution(db, "openai", { name: "OpenAI" });
    const jhu = await seedInstitution(db, "jhu", { name: "Johns Hopkins University" });
    await db.insert(paperInstitutions).values([
      { paperId: p, institutionId: jhu, via: "author_affiliation", authorCount: 1 },
      { paperId: p, institutionId: openai, via: "author_affiliation", authorCount: 30 },
    ]);
    await db.insert(paperNotes).values({
      paperId: p, signals: {}, contextSnapshot: {}, model: "m", promptVersion: "v", sourceHash: "h",
      sections: { [SUMMARY_KEY]: { md: "GPT-3를 **학습해** in-context learning을 검증한 논문이다.\n\n둘째 문단.", anchors: [], status: "ok" } },
    });
    const id = await loadPaperCardIdentity(db, p);
    expect(CARD_AUTHORS_ALL).toBe(3);
    expect(id).toEqual({
      teaser: { text: "GPT-3를 학습해 in-context learning을 검증한 논문이다.", source: "note" },
      authors: [{ name: "Tom B. Brown", slug: "a0" }, { name: "Benjamin Mann", slug: "a1" }],
      lastAuthor: { name: "Jared Kaplan", slug: "a4" },
      authorCount: 5,
      institutions: [{ name: "OpenAI", slug: "openai" }, { name: "Johns Hopkins University", slug: "jhu" }], // 소속 저자 수 내림(display.ts)
    });
    expect(await loadPaperCardIdentity(db, "00000000-0000-0000-0000-000000000000")).toBeNull();
  });

  it("근거 부족(insufficient) 노트 요약은 쓰지 않고 TL;DR로(홈 스포트라이트와 같은 잣대) · 저자·기관이 없으면 빈 목록", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P" });
    await db.update(papers).set({ tldr: "S2 tldr." }).where(eq(papers.id, p));
    await db.insert(paperNotes).values({
      paperId: p, signals: {}, contextSnapshot: {}, model: "m", promptVersion: "v", sourceHash: "h",
      sections: { [SUMMARY_KEY]: { md: "근거가 부족한 요약.", anchors: [], status: "insufficient" } },
    });
    expect(await loadPaperCardIdentity(db, p)).toEqual({ teaser: { text: "S2 tldr.", source: "tldr" }, authors: [], lastAuthor: null, authorCount: 0, institutions: [] });
    // 셋 이하면 모두(끝 저자 따로 없음)
    for (const [i, n] of ["A", "B", "C"].entries()) await linkAuthor(db, p, await seedAuthorRow(db, `x${i}`, { name: n }), i, null);
    const three = await loadPaperCardIdentity(db, p);
    expect([three?.authors.map((a) => a.name), three?.lastAuthor, three?.authorCount]).toEqual([["A", "B", "C"], null, 3]);
  });
});
