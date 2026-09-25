import { describe, it, expect, vi } from "vitest";
import { resolveMetadataWithSource } from "@/ingest/resolve";
import type { PaperMeta } from "@/ingest/semantic-scholar";

const META: PaperMeta = {
  s2Id: "abc",
  title: "Attention Is All You Need",
  abstract: null,
  venue: "NeurIPS",
  publicationDate: "2017-06-12",
  arxivId: "1706.03762",
  authors: [{ name: "Ashish Vaswani", affiliation: "Google Brain", affiliations: ["Google Brain"], authorId: null }],
  citationCount: null, influentialCitationCount: null, referenceCount: null,
  fieldsOfStudy: [], tldr: null, doi: null, openAccessPdfUrl: null, publicationVenue: null,
};

describe("resolveMetadataWithSource — 해소 순서(구 resolveMetadata 래퍼 핀 6건)", () => {
  it("첫 페이지에 arXiv ID가 있으면 ID 조회를 우선한다", async () => {
    const byId = vi.fn(async () => META);
    const byTitle = vi.fn();
    const meta = (await resolveMetadataWithSource("Title\narXiv:1706.03762v5", { byId, byTitle }))?.meta;
    expect(byId).toHaveBeenCalledWith("1706.03762");
    expect(byTitle).not.toHaveBeenCalled();
    expect(meta).toEqual(META);
  });

  it("arXiv ID가 없으면 제목 매치로 폴백한다", async () => {
    const byId = vi.fn();
    const byTitle = vi.fn(async () => META);
    const meta = (await resolveMetadataWithSource("Attention Is All You Need\nVaswani et al.", { byId, byTitle }))?.meta;
    expect(byTitle).toHaveBeenCalledWith("Attention Is All You Need");
    expect(meta).toEqual(META);
  });

  it("ID 조회 실패 시 제목 매치를 시도한다", async () => {
    const byId = vi.fn(async () => null);
    const byTitle = vi.fn(async () => META);
    const meta = (await resolveMetadataWithSource("Attention Is All You Need\narXiv:9999.99999", { byId, byTitle }))?.meta;
    expect(meta).toEqual(META);
  });

  // 폴백 사슬(2026-09-20) 이후: 제목을 추정할 수 있으면 pdf_only로 붙으므로, null은 첫 페이지
  // 텍스트 자체가 없을 때만이다(needs_review = "읽을 것이 없음"). 사슬 전체는 resolve-source.test.ts.
  it("첫 페이지 텍스트가 없으면 null (needs_review 대상)", async () => {
    const byId = vi.fn(async () => null);
    const byTitle = vi.fn(async () => null);
    const arxiv = vi.fn(async () => null);
    expect(await resolveMetadataWithSource("", { byId, byTitle, arxiv })).toBeNull();
  });

  it("본문·제목 실패 후 arxivHint로 폴백한다(E-4 재개)", async () => {
    const byId = vi.fn(async (id: string) => (id === "2401.00001" ? META : null));
    const byTitle = vi.fn(async () => null);
    const meta = (await resolveMetadataWithSource("gibberish no id no title", { byId, byTitle }, "2401.00001"))?.meta;
    expect(meta).toEqual(META);
    expect(byId).toHaveBeenCalledWith("2401.00001");
  });

  it("arxivHint는 본문 추출보다 나중 — 본문 id가 있으면 힌트를 안 쓴다", async () => {
    const byId = vi.fn(async () => META);
    const byTitle = vi.fn();
    await resolveMetadataWithSource("arXiv:1706.03762", { byId, byTitle }, "2401.99999");
    expect(byId).toHaveBeenCalledWith("1706.03762");
    expect(byId).not.toHaveBeenCalledWith("2401.99999");
  });
});
