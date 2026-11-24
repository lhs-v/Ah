// 저자 현 소속 출처(저자 스펙 §16 — src/verify/author/affiliation-source.ts) — 규칙 한 벌(파서·인박스 API 공용)과 "그 페이지에 그 문장이 있나".
// 실 네트워크 0 — 페이지는 가짜 fetchPage.
import { describe, it, expect } from "vitest";
import {
  AFFILIATION_PROBLEM_REASON, NAME_NOT_ON_PAGE, QUOTE_NOT_ON_PAGE, WINDOW_COVERAGE, affiliationRuleProblem, asOfToDate, checkAffiliationSource,
  clipAffiliationProposal, findQuoteOnPage, isAffiliationSourceUrl, normalizeAsOf, quoteHasContext, quoteNamesAffiliation, readAffiliationProposal,
  toAffiliationProposal, type FetchPage,
} from "@/verify/author/affiliation-source";
import { htmlToText } from "@/verify/http-check";

const NOW = new Date("2026-11-16T09:00:00Z");

describe("규칙 — 인용 안의 이름 · 출처 주소 · asOf", () => {
  it("이름은 낱말 열로(대소문자·공백·구두점 무시 · 경계 지킴) — 한중일은 글자 이음", () => {
    expect(quoteNamesAffiliation("Research Scientist at Google DeepMind.", "google deepmind")).toBe(true);
    expect(quoteNamesAffiliation("at DeepMind", "Deep Mind")).toBe(true);
    expect(quoteNamesAffiliation("co-founder of Character.AI", "Character AI")).toBe(true);
    expect(quoteNamesAffiliation("the paper was submitted", "MIT")).toBe(false);
    expect(quoteNamesAffiliation("I joined OpenAI", "Anthropic")).toBe(false);
    expect(quoteNamesAffiliation("東京大学で研究しています", "東京大学")).toBe(true);
  });
  it("출처 주소 = https 공개 주소 · S2 프로필 아님", () => {
    expect(isAffiliationSourceUrl("https://noamshazeer.com/")).toBe(true);
    for (const u of ["http://noamshazeer.com/", "https://www.semanticscholar.org/author/1", "https://api.semanticscholar.org/x", "https://10.0.0.1/", "ftp://x.org/"]) {
      expect({ u, ok: isAffiliationSourceUrl(u) }).toEqual({ u, ok: false });
    }
  });
  it("asOf — 셋 꼴만 · 실재하는 날 · 미래 아님 / 날짜로 펴기", () => {
    expect(["2023", "2023-04", "2023-04-20", " 2026-11-16 "].map((v) => normalizeAsOf(v, NOW))).toEqual(["2023", "2023-04", "2023-04-20", "2026-11-16"]);
    expect(["2026-11-17", "2027", "1899", "2023-13", "2023-02-29", "Apr 2023", ""].map((v) => normalizeAsOf(v, NOW))).toEqual(Array(7).fill(null));
    expect([asOfToDate("2023"), asOfToDate("2023-04"), asOfToDate("2023-04-20")]).toEqual(["2023-01-01", "2023-04-01", "2023-04-20"]);
  });
  it("이름만인 인용은 출처가 아니다 — 이름 말고 낱말 둘 이상 · 한중일은 이름 밖 글자 넷 이상", () => {
    expect(quoteHasContext("Research Scientist, OpenAI", "OpenAI")).toBe(true);
    expect(quoteHasContext("Noam Shazeer, Google", "Google")).toBe(true);
    expect(quoteHasContext("東京大学で研究しています", "東京大学")).toBe(true);
    expect([quoteHasContext("OpenAI", "OpenAI"), quoteHasContext("at OpenAI", "OpenAI"), quoteHasContext("Google DeepMind", "Google DeepMind"), quoteHasContext("東京大学です", "東京大学")])
      .toEqual([false, false, false, false]);
  });
  it("toAffiliationProposal — 규칙 밖이면 null(파서·API 한 벌)", () => {
    expect(toAffiliationProposal({ name: "Uni X", url: "https://x.org/", quote: "a professor at Uni X", asOf: "2024" }, NOW))
      .toEqual({ name: "Uni X", url: "https://x.org/", quote: "a professor at Uni X", asOf: "2024" });
    expect(toAffiliationProposal({ name: "Uni X", url: "https://x.org/", quote: "elsewhere" }, NOW)).toBeNull();
    expect(toAffiliationProposal({ name: "Uni X", url: "https://x.org/", quote: "at Uni X" }, NOW)).toBeNull();
    expect(toAffiliationProposal({ name: "x".repeat(201), url: "https://x.org/", quote: "x".repeat(201) }, NOW)).toBeNull();
  });
});

describe("findQuoteOnPage — exact · window · 없음", () => {
  const page = htmlToText("<h1>Noam Shazeer</h1><p>I am a co-founder of Character.AI.</p><p>In 2024 I returned to Google, where I co-lead Gemini.</p>");
  it("인용 전체가 이어서 있으면 exact — HTML 공백·따옴표·대소문자는 무시", () => {
    expect(findQuoteOnPage(page, "In 2024 I returned to   GOOGLE, where I co-lead Gemini", "Google")).toBe("exact");
  });
  it(`이름 자리 앞뒤 인용 길이 창에 인용 낱말 ${WINDOW_COVERAGE * 100}% 이상이면 window(검색 요약에서 옮기며 한두 낱말이 달라진 인용)`, () => {
    expect(findQuoteOnPage(page, "In 2024 he returned to Google, where he co-leads Gemini", "Google")).toBe("window");
    // 이름은 있지만 인용 낱말이 창에 모자라면 없음
    expect(findQuoteOnPage(page, "Google hired him as chief scientist of its new robotics division", "Google")).toBeNull();
    expect(findQuoteOnPage(page, "a professor at Stanford", "Stanford")).toBeNull();
  });
});

describe("checkAffiliationSource — 가짜 페이지", () => {
  const fake = (pages: Record<string, string>): FetchPage => async (url) =>
    url in pages ? { ok: true, url, text: htmlToText(pages[url]) } : { ok: false, reason: "페이지를 열지 못함(HTTP 404)" };
  const p = { name: "Google", url: "https://noamshazeer.com/", quote: "In 2024 I returned to Google", asOf: "2024" };
  it("문장이 있으면 ok(어떻게 맞았나·받은 시각·최종 주소)", async () => {
    expect(await checkAffiliationSource(p, fake({ [p.url]: "<p>In 2024 I returned to Google.</p>" }), () => NOW))
      .toEqual({ ok: true, match: "exact", finalUrl: p.url, fetchedAt: NOW.toISOString() });
  });
  it("못 엶 → 받기 사유 · 문장 없음(이름은 있음) · 둘 다 없음 · 받기가 던져도 실패로", async () => {
    expect(await checkAffiliationSource(p, fake({}), () => NOW)).toEqual({ ok: false, reason: "페이지를 열지 못함(HTTP 404)", fetchedAt: NOW.toISOString() });
    expect(await checkAffiliationSource(p, fake({ [p.url]: "<p>Google Scholar profile</p>" }), () => NOW)).toMatchObject({ ok: false, reason: QUOTE_NOT_ON_PAGE });
    expect(await checkAffiliationSource(p, fake({ [p.url]: "<p>Hello</p>" }), () => NOW)).toMatchObject({ ok: false, reason: NAME_NOT_ON_PAGE });
    expect(await checkAffiliationSource(p, async () => { throw new Error("boom"); }, () => NOW)).toMatchObject({ ok: false, reason: "페이지를 열지 못함(연결 실패)" });
  });
});

describe("규칙 한 벌 — affiliationRuleProblem(검증기 apply · 인박스 API) · 읽기는 꼴만(readAffiliationProposal — 2026-11-24)", () => {
  const ok = { name: "Uni X", url: "https://x.org/", quote: "a professor at Uni X" };
  it("검사 순서대로 첫 문제 하나 — 이름 · 이름 길이 · 주소 없음 · 출처가 될 수 없는 주소 · 문장 · 문장 길이 · 문장에 이름 · 맥락", () => {
    expect(affiliationRuleProblem(ok)).toBeNull();
    expect(affiliationRuleProblem({ ...ok, name: "" })).toBe("no_name");
    expect(affiliationRuleProblem({ ...ok, name: "x".repeat(201) })).toBe("name_too_long");
    expect(affiliationRuleProblem({ ...ok, url: "" })).toBe("no_url");
    expect(affiliationRuleProblem({ ...ok, url: "http://x.org/" })).toBe("bad_url");
    expect(affiliationRuleProblem({ ...ok, url: "https://www.semanticscholar.org/author/1" })).toBe("bad_url");
    expect(affiliationRuleProblem({ ...ok, quote: "" })).toBe("no_quote");
    expect(affiliationRuleProblem({ ...ok, quote: `Uni X ${"x".repeat(1000)}` })).toBe("quote_too_long");
    expect(affiliationRuleProblem({ ...ok, quote: "a professor elsewhere" })).toBe("quote_lacks_name");
    expect(affiliationRuleProblem({ ...ok, quote: "at Uni X" })).toBe("quote_lacks_context");
    // 사유 문구는 사람 말 — 카드 "확인하지 못한 까닭" 자리에 그대로(내부 용어 없음)
    for (const reason of Object.values(AFFILIATION_PROBLEM_REASON)) for (const term of ["LLM", "url", "quote", "S2"]) expect(reason).not.toContain(term);
  });
  it("🔴 그 기관의 다른 이름이면 문장이 그 기관을 말한 것이다(SSI = Safe Superintelligence Inc.) — 맥락 낱말은 문장에 든 이름을 빼고 센다", () => {
    const ssi = { name: "Safe Superintelligence Inc.", url: "https://ssi.inc/updates", quote: "I will be CEO of SSI going forward" };
    expect(affiliationRuleProblem(ssi)).toBe("quote_lacks_name");
    expect(affiliationRuleProblem(ssi, ["SSI"])).toBeNull();
    expect(quoteNamesAffiliation(ssi.quote, ssi.name, ["SSI"])).toBe(true);
    expect(affiliationRuleProblem({ ...ssi, quote: "SSI" }, ["SSI"])).toBe("quote_lacks_context");
    // 다른 이름도 낱말 경계를 지킨다("SSI"는 "assist" 안에 없다)
    expect(affiliationRuleProblem({ ...ssi, quote: "I assist the team at a new lab" }, ["SSI"])).toBe("quote_lacks_name");
  });
  it("readAffiliationProposal — trim·공백 고르기 · 공개 http(s) 주소만(그 밖은 '') · asOf 정규화 · 이름도 주소도 없으면 null · 길이는 자르지 않는다(남길 때 clip)", () => {
    expect(readAffiliationProposal({ name: "  Uni   X ", url: " https://x.org/ ", quote: "a\n professor at Uni X", asOf: "2024-13" }, NOW))
      .toEqual({ name: "Uni X", url: "https://x.org/", quote: "a professor at Uni X", asOf: null });
    expect(readAffiliationProposal({ name: "Uni X", url: "http://x.org/", quote: "q" }, NOW)?.url).toBe("http://x.org/");
    for (const url of ["https://10.0.0.1/", "javascript:alert(1)", "ftp://x.org/", 7]) expect(readAffiliationProposal({ name: "Uni X", url, quote: "q" }, NOW)?.url).toBe("");
    expect(readAffiliationProposal({ name: " ", url: "javascript:alert(1)", quote: "q" }, NOW)).toBeNull();
    const long = readAffiliationProposal({ name: "Uni X", url: "https://x.org/", quote: "q".repeat(1500) }, NOW)!;
    expect(long.quote).toHaveLength(1500);
    expect(clipAffiliationProposal(long).quote).toHaveLength(1000);
    // toAffiliationProposal = 읽기 + 규칙(다른 이름 포함)
    expect(toAffiliationProposal({ name: "Safe Superintelligence Inc.", url: "https://ssi.inc/", quote: "CEO of SSI now" }, NOW, ["SSI"])).not.toBeNull();
  });
  it("🔴 페이지 확인도 다른 이름까지 — window 창은 다른 이름 자리에서도 열리고, 사유는 다른 이름이 있으면 '문장을 찾지 못함'", async () => {
    const page = htmlToText("<h1>Updates</h1><p>Ilya Sutskever is now the chief executive officer of SSI, effective July 2025.</p>");
    const fake: FetchPage = async (url) => ({ ok: true, url, text: page });
    const p = { name: "Safe Superintelligence Inc.", url: "https://ssi.inc/updates", quote: "Daniel Gross is the CEO of Safe Superintelligence", asOf: null };
    expect(await checkAffiliationSource(p, fake, () => NOW)).toMatchObject({ ok: false, reason: NAME_NOT_ON_PAGE });
    expect(await checkAffiliationSource(p, fake, () => NOW, ["SSI"])).toMatchObject({ ok: false, reason: QUOTE_NOT_ON_PAGE });
    const viaAlias = { ...p, quote: "Ilya Sutskever is now the CEO of SSI, effective July 2025" };
    expect(findQuoteOnPage(page, viaAlias.quote, viaAlias.name)).toBeNull();
    expect(findQuoteOnPage(page, viaAlias.quote, viaAlias.name, ["SSI"])).toBe("window");
  });
});
