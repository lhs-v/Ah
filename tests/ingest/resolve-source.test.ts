/**
 * 인박스 여정 §4.B — 메타 해소 **경로 기록**. resolveMetadataWithSource는 붙은 메타와 함께
 * "어느 경로로 붙었나"(arxiv_id | title_match | manual)를 돌려준다. 도착 확인 카드(T4 B)는
 * title_match일 때만 사람에게 묻고, arXiv ID 직행은 무음이다(§0 D3).
 * override는 사람이 "이 논문이 아니다 — 이 arXiv ID다"라고 말한 경로라 힌트를 **먼저** 시도한다.
 *
 * 구 resolveMetadata(래퍼, 09-25 제거)의 순서 핀 6건은 tests/ingest/resolve.test.ts가 그대로 지킨다 —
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
  authors: [{ name: "Ashish Vaswani", affiliation: "Google Brain", affiliations: ["Google Brain"], authorId: null }],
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

  it("사슬이 전부 실패해도 첫 페이지 텍스트가 없을 때만 null(needs_review 대상)", async () => {
    const byId = vi.fn(async () => null);
    const byTitle = vi.fn(async () => null);
    const arxiv = vi.fn(async () => null);
    expect(await resolveMetadataWithSource("", { byId, byTitle, arxiv })).toBeNull();
    expect(await resolveMetadataWithSource("   \n \n", { byId, byTitle, arxiv })).toBeNull();
    expect(arxiv).not.toHaveBeenCalled(); // 후보 ID 자체가 없다
  });
});

/**
 * 폴백 사슬(2026-09-20 사용자 결정) — S2가 모르는 논문도 **자동으로** 서재에 들어온다.
 * S2(1단) → arXiv Atom API(2단) → PDF 제목 추정(3단). 사람이 누르는 "메타 없이 계속" 버튼은 없고,
 * needs_review는 "PDF 텍스트조차 없음"으로 좁아진다.
 */
describe("resolveMetadataWithSource — 폴백 사슬 2·3단", () => {
  const ARXIV_META: PaperMeta = {
    ...META, s2Id: null, title: "Gemini: A Family of Highly Capable Multimodal Models",
    arxivId: "2312.11805", venue: null, fieldsOfStudy: ["cs.CL"],
  };

  it("S2 3경로가 전부 비면 본문 arXiv ID로 arXiv API를 두드린다(source 'arxiv_api')", async () => {
    const byId = vi.fn(async () => null);
    const byTitle = vi.fn(async () => null);
    const arxiv = vi.fn(async () => ARXIV_META);
    const r = await resolveMetadataWithSource(
      "Gemini: A Family of Highly Capable Multimodal Models\narXiv:2312.11805", { byId, byTitle, arxiv },
    );
    expect(r).toEqual({ meta: ARXIV_META, source: "arxiv_api" });
    // S2를 먼저 다 써 본 뒤에만 내려간다 — 계량·venue를 주는 쪽이 여전히 1순위다.
    expect(byId).toHaveBeenCalledWith("2312.11805");
    expect(byTitle).toHaveBeenCalledWith("Gemini: A Family of Highly Capable Multimodal Models");
    expect(arxiv).toHaveBeenCalledWith("2312.11805");
  });

  it("본문 ID가 없으면 힌트를 arXiv API 후보로 쓴다", async () => {
    const byId = vi.fn(async () => null);
    const byTitle = vi.fn(async () => null);
    const arxiv = vi.fn(async () => ARXIV_META);
    const r = await resolveMetadataWithSource("제목만 있는 첫 페이지", { byId, byTitle, arxiv }, "2312.11805");
    expect(r?.source).toBe("arxiv_api");
    expect(arxiv).toHaveBeenCalledWith("2312.11805");
  });

  it("arXiv API도 실패하면 PDF 추정 제목으로 붙인다(source 'pdf_only' · 본문 ID 보존)", async () => {
    const byId = vi.fn(async () => null);
    const byTitle = vi.fn(async () => null);
    const arxiv = vi.fn(async () => null);
    const r = await resolveMetadataWithSource(
      "Some Unknown Technical Report\narXiv:2312.11805", { byId, byTitle, arxiv },
    );
    expect(r?.source).toBe("pdf_only");
    expect(r?.meta.title).toBe("Some Unknown Technical Report");
    expect(r?.meta.s2Id).toBeNull();
    expect(r?.meta.arxivId).toBe("2312.11805"); // fetch_pdf·주간 S2 채움이 쓸 유일한 식별자
    expect(r?.meta.authors).toEqual([]);
    expect(r?.meta.fieldsOfStudy).toEqual([]);
  });

  it("후보 ID가 아예 없으면 arXiv API를 부르지 않고 바로 pdf_only(arxivId null)", async () => {
    const byId = vi.fn(async () => null);
    const byTitle = vi.fn(async () => null);
    const arxiv = vi.fn(async () => null);
    const r = await resolveMetadataWithSource("A Report Without Any Identifier", { byId, byTitle, arxiv });
    expect(r?.source).toBe("pdf_only");
    expect(r?.meta.arxivId).toBeNull();
    expect(arxiv).not.toHaveBeenCalled();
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

  it("override 힌트가 S2에서 실패하면 **그 힌트로** arXiv API를 시도한다(source 'arxiv_api')", async () => {
    const byId = vi.fn(async (id: string) => (id === "1706.03762" ? META : null));
    const byTitle = vi.fn(async () => null);
    const arxiv = vi.fn(async (id: string) => ({ ...META, s2Id: null, arxivId: id }));
    const r = await resolveMetadataWithSource(
      "Title\narXiv:1706.03762", { byId, byTitle, arxiv }, "2312.11805", { override: true },
    );
    expect(r?.source).toBe("arxiv_api");
    expect(r?.meta.arxivId).toBe("2312.11805");
    // 평상 순서로 내려가지 않는다(리뷰 라운드 1) — 사람이 방금 거부한 본문 ID·제목 매칭은 건너뛴다.
    expect(byId).toHaveBeenCalledTimes(1);
    expect(byId).toHaveBeenCalledWith("2312.11805");
    expect(byTitle).not.toHaveBeenCalled();
    expect(arxiv).toHaveBeenCalledTimes(1);
    expect(arxiv).toHaveBeenCalledWith("2312.11805");
  });

  it("override 힌트가 arXiv에서도 실패하면 pdf_only로 붙이되 **사용자 ID를 보존**한다", async () => {
    const byId = vi.fn(async () => null);
    const byTitle = vi.fn(async () => null);
    const arxiv = vi.fn(async () => null);
    const r = await resolveMetadataWithSource(
      "Wrong Paper Title\narXiv:1706.03762", { byId, byTitle, arxiv }, "9999.99999", { override: true },
    );
    expect(r?.source).toBe("pdf_only");
    expect(r?.meta.arxivId).toBe("9999.99999"); // 본문 ID가 아니라 사람이 준 ID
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
