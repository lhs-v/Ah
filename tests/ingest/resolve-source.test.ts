/**
 * 인박스 여정 §4.B — 메타 해소 **경로 기록**. resolveMetadataWithSource는 붙은 메타와 함께
 * "어느 경로로 붙었나"(arxiv_id | title_match | manual)를 돌려준다. 도착 확인 카드(T4 B)는
 * title_match일 때만 사람에게 묻고, arXiv ID 직행은 무음이다(§0 D3).
 * override는 사람이 "이 논문이 아니다 — 이 arXiv ID다"라고 말한 경로라 힌트를 **먼저** 시도한다.
 *
 * 기존 resolveMetadata(래퍼)의 순서 핀 6건은 tests/ingest/resolve.test.ts가 그대로 지킨다 —
 * 이 파일은 그 위에 "경로 이름"과 override만 얹는다.
 */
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
  authors: [{ name: "Ashish Vaswani", affiliation: "Google Brain", authorId: null }],
  citationCount: null, influentialCitationCount: null, referenceCount: null,
  fieldsOfStudy: [], tldr: null, doi: null, openAccessPdfUrl: null, publicationVenue: null,
};

describe("resolveMetadataWithSource — 경로 4가지", () => {
  it("본문 arXiv ID로 붙으면 source 'arxiv_id'(확인 카드 없음)", async () => {
    const byId = vi.fn(async () => META);
    const byTitle = vi.fn();
    const r = await resolveMetadataWithSource("Title\narXiv:1706.03762v5", { byId, byTitle });
    expect(r).toEqual({ meta: META, source: "arxiv_id" });
    expect(byTitle).not.toHaveBeenCalled();
  });

  it("제목 매칭으로 붙으면 source 'title_match'(확인 카드 대상)", async () => {
    const byId = vi.fn(async () => null);
    const byTitle = vi.fn(async () => META);
    const r = await resolveMetadataWithSource("Attention Is All You Need\nVaswani et al.", { byId, byTitle });
    expect(r).toEqual({ meta: META, source: "title_match" });
    expect(byTitle).toHaveBeenCalledWith("Attention Is All You Need");
  });

  it("본문·제목 실패 후 힌트로 붙으면 source 'manual'(사람이 준 ID)", async () => {
    const byId = vi.fn(async (id: string) => (id === "2401.00001" ? META : null));
    const byTitle = vi.fn(async () => null);
    const r = await resolveMetadataWithSource("gibberish", { byId, byTitle }, "2401.00001");
    expect(r).toEqual({ meta: META, source: "manual" });
  });

  it("셋 다 실패하면 null(needs_review 대상)", async () => {
    const byId = vi.fn(async () => null);
    const byTitle = vi.fn(async () => null);
    expect(await resolveMetadataWithSource("gibberish", { byId, byTitle })).toBeNull();
  });
});

describe("resolveMetadataWithSource — override(§4.B [다른 논문])", () => {
  it("override ∧ 힌트면 본문 ID보다 힌트를 먼저 시도하고 source 'manual'", async () => {
    const byId = vi.fn(async (id: string) => (id === "2401.00001" ? META : null));
    const byTitle = vi.fn();
    const r = await resolveMetadataWithSource(
      "Wrong Paper\narXiv:1706.03762", { byId, byTitle }, "2401.00001", { override: true },
    );
    expect(r).toEqual({ meta: META, source: "manual" });
    expect(byId).toHaveBeenNthCalledWith(1, "2401.00001"); // 본문 ID(1706.03762)보다 먼저
    expect(byTitle).not.toHaveBeenCalled();
  });

  it("override여도 힌트가 없으면 평상 순서(본문 ID 우선)", async () => {
    const byId = vi.fn(async () => META);
    const byTitle = vi.fn();
    const r = await resolveMetadataWithSource("arXiv:1706.03762", { byId, byTitle }, null, { override: true });
    expect(r).toEqual({ meta: META, source: "arxiv_id" });
    expect(byId).toHaveBeenCalledWith("1706.03762");
  });

  it("override 힌트가 실패하면 즉시 null이다 — 평상 순서로 내려가 방금 거부당한 오매칭을 다시 붙이지 않는다(리뷰 라운드 1)", async () => {
    const byId = vi.fn(async (id: string) => (id === "1706.03762" ? META : null));
    const byTitle = vi.fn(async () => null);
    const r = await resolveMetadataWithSource(
      "Title\narXiv:1706.03762", { byId, byTitle }, "9999.99999", { override: true },
    );
    expect(r).toBeNull();
    expect(byId).toHaveBeenCalledTimes(1);
    expect(byId).toHaveBeenCalledWith("9999.99999");
    expect(byTitle).not.toHaveBeenCalled();
  });

  it("override 없이는 힌트가 마지막(기존 계약 불변)", async () => {
    const byId = vi.fn(async (id: string) => (id === "1706.03762" ? META : null));
    const byTitle = vi.fn(async () => null);
    const r = await resolveMetadataWithSource("Title\narXiv:1706.03762", { byId, byTitle }, "2401.00001");
    expect(r?.source).toBe("arxiv_id");
    expect(byId).not.toHaveBeenCalledWith("2401.00001");
  });
});
