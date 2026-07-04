import { describe, it, expect, vi, afterEach } from "vitest";
import { s2ByArxivId, s2MatchByTitle, toPaperMeta } from "@/ingest/semantic-scholar";

const S2_PAPER = {
  paperId: "abc123",
  title: "Attention Is All You Need",
  abstract: "The dominant sequence transduction models...",
  venue: "Neural Information Processing Systems",
  publicationDate: "2017-06-12",
  externalIds: { ArXiv: "1706.03762" },
  authors: [
    { name: "Ashish Vaswani", affiliations: ["Google Brain"] },
    { name: "Noam Shazeer", affiliations: [] },
  ],
};

afterEach(() => vi.unstubAllGlobals());

describe("s2ByArxivId", () => {
  it("arXiv ID로 논문을 조회해 매핑한다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(S2_PAPER))));
    const meta = await s2ByArxivId("1706.03762");
    expect(meta?.title).toBe("Attention Is All You Need");
    expect(meta?.authors[0]).toEqual({ name: "Ashish Vaswani", affiliation: "Google Brain" });
  });

  it("404면 null", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not found", { status: 404 })));
    expect(await s2ByArxivId("0000.00000")).toBeNull();
  });
});

describe("s2MatchByTitle", () => {
  it("타이틀 매치 결과의 첫 항목을 매핑한다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ data: [{ ...S2_PAPER, matchScore: 180 }] }))),
    );
    const meta = await s2MatchByTitle("Attention Is All You Need");
    expect(meta?.s2Id).toBe("abc123");
    expect(meta?.arxivId).toBe("1706.03762");
  });

  it("매치 없음(404)이면 null", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    expect(await s2MatchByTitle("nonexistent paper xyz")).toBeNull();
  });
});

describe("toPaperMeta", () => {
  it("venue/abstract가 없어도 동작한다", () => {
    const meta = toPaperMeta({ paperId: "x", title: "T", authors: [] });
    expect(meta?.venue).toBeNull();
    expect(meta?.publicationDate).toBeNull();
  });

  it("title이 없으면 null (needs_review로 흘러가야 함)", () => {
    expect(toPaperMeta({ paperId: "x", authors: [] })).toBeNull();
  });

  it("name 없는 저자는 걸러낸다", () => {
    const meta = toPaperMeta({ paperId: "x", title: "T", authors: [{ name: null }, { name: "Kim", affiliations: [] }] });
    expect(meta?.authors).toEqual([{ name: "Kim", affiliation: null }]);
  });
});
