/**
 * 서지만 있는 논문(2026-11-25 — 공개 PDF를 얻지 못한 논문, src/papers/no-pdf.ts)의 인입 사슬.
 *   ① fetch_pdf — 받을 곳이 없으면 no_open_pdf · 주소가 PDF를 주지 않으면(401·403·그 밖 4xx·웹 페이지) blocked · 없어지면(404·410) gone — 셋 다 실패가
 *      아니라 그 사실을 적고 metadata로 잇는다 · 잠깐의 실패(시간 초과·5xx·429)는 던진다(인입 재시도) — 큐의 마지막 시도면 blocked(WRIST 실례 · arXiv 정본은 던진다)
 *   ② 공개 PDF 응답 갈래(classifyPdfResponse) — %PDF- 머리로 판정(content-type은 믿지 않는다)
 *   ③ metadata — 수집 입구가 아는 S2 신원(S2 id → DOI)으로 묻는다(제목 검색 없음 — 도착 확인 카드 없음 · arXiv 논문도 — EarDynamic 실사고) · S2가 arXiv ID를
 *      새로 주면 arXiv PDF를 받으러 간다 · S2 레코드가 arXiv ID를 몰라도 이미 아는 arXiv ID는 지우지 않는다
 *   ④ embed — 초록도 본문도 없으면 제목(앵커·지도 자리)
 *   ⑤ PDF 붙이기 — 까닭을 지우고 보통 사슬(extract)
 *   ⑥ arXiv ID 한 규칙(s2ArxivIdOf) — 공개 PDF가 arXiv 주소면 arXiv 논문(EarDynamic 실례)
 */
import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { ingestJobs, papers } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";
import { NoPdfError, classifyPdfResponse, fetchPdfFromUrl, looksLikePdf } from "@/ingest/fetch-pdf";
import { resolveMetadataWithSource } from "@/ingest/resolve";
import { attachPdfToPaper } from "@/ingest/attach-pdf";
import { s2ArxivIdOf, toBatchFacts, toCandidatePaper, toPaperMeta, toReferenceItem, type PaperMeta } from "@/ingest/semantic-scholar";
import { isBibliographyOnly } from "@/papers/no-pdf";
import { canCollect, pdfSourceOf } from "@/ingest/collect-rule";

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]); // "%PDF-1.7"
const META: PaperMeta = {
  s2Id: "S-ACM", title: "The Information Visualizer", abstract: null, venue: "CHI", publicationDate: "1991-04-01", arxivId: null,
  citationCount: 900, influentialCitationCount: 40, referenceCount: 20, fieldsOfStudy: [], tldr: null, doi: "10.1145/108844.108874",
  openAccessPdfUrl: null, publicationVenue: null, authors: [],
};

function deps(over: Partial<Parameters<typeof makeSteps>[0]> = {}) {
  return {
    extractPdf: vi.fn(), resolve: vi.fn(async () => ({ meta: META, source: "s2_id" as const })), citations: vi.fn(async () => []),
    references: vi.fn(async () => []), embed: vi.fn(async () => [0.1, 0.2]), fetchPdf: vi.fn(async () => PDF), fetchPdfUrl: vi.fn(async () => PDF),
    storageDir: fs.mkdtempSync(path.join(os.tmpdir(), "pw-nopdf-")), ...over,
  };
}
const jobs = async (db: TestDb, id: string) => (await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, id))).map((j) => j.step);
const paperOf = async (db: TestDb, id: string) => (await db.select().from(papers).where(eq(papers.id, id)))[0];

describe("fetch_pdf — 공개 PDF를 얻지 못하면 서지만 있는 논문(실패가 아니다)", () => {
  it("받을 곳이 없으면(arXiv도 공개 PDF 주소도 없음) no_open_pdf + 시각 · metadata로 잇는다 · 내려받기 없음", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "external", s2Id: "S-ACM", status: "processing" }).returning();
    const d = deps();
    await makeSteps(d).fetch_pdf(db, p.id);
    expect(d.fetchPdf).not.toHaveBeenCalled();
    expect(d.fetchPdfUrl).not.toHaveBeenCalled();
    const after = await paperOf(db, p.id);
    expect([after.noPdfReason, after.pdfPath, after.noPdfAt instanceof Date]).toEqual(["no_open_pdf", null, true]);
    expect(await jobs(db, p.id)).toEqual(["metadata"]);
  });

  it("주소가 막히면 blocked · 없어지면 gone — 둘 다 metadata로 잇고 PDF를 쓰지 않는다", async () => {
    for (const [err, reason] of [[new NoPdfError("blocked", "HTTP 403"), "blocked"], [new NoPdfError("gone", "HTTP 404"), "gone"]] as const) {
      const db = await createTestDb();
      const [p] = await db.insert(papers).values({ kind: "external", s2Id: "S", openAccessPdfUrl: "https://dl.acm.org/doi/pdf/x" }).returning();
      await makeSteps(deps({ fetchPdfUrl: vi.fn(async () => { throw err; }) })).fetch_pdf(db, p.id);
      expect((await paperOf(db, p.id)).noPdfReason).toBe(reason);
      expect(await jobs(db, p.id)).toEqual(["metadata"]);
    }
  });

  it("잠깐의 실패(시간 초과·5xx·429)는 던진다 — 인입 재시도가 맡고 까닭을 적지 않는다(종전 그대로)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "external", s2Id: "S", openAccessPdfUrl: "https://example.edu/a.pdf" }).returning();
    await expect(makeSteps(deps({ fetchPdfUrl: vi.fn(async () => { throw new Error("pdf url HTTP 503"); }) })).fetch_pdf(db, p.id)).rejects.toThrow(/503/);
    expect((await paperOf(db, p.id)).noPdfReason).toBeNull();
    expect(await jobs(db, p.id)).toEqual([]);
  });

  it("공개 PDF를 받으면 보통 사슬(extract) — 서지만 있는 논문이 아니다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "external", s2Id: "S", openAccessPdfUrl: "https://example.edu/a.pdf" }).returning();
    await makeSteps(deps()).fetch_pdf(db, p.id);
    const after = await paperOf(db, p.id);
    expect([after.noPdfReason, after.pdfPath != null]).toEqual([null, true]);
    expect(await jobs(db, p.id)).toEqual(["extract"]);
  });
});

describe("classifyPdfResponse · fetchPdfFromUrl — 공개 PDF 응답의 갈래", () => {
  it("PDF 머리(%PDF-)면 PDF — 앞 공백 허용 · content-type은 보지 않는다", () => {
    expect(looksLikePdf(PDF)).toBe(true);
    expect(looksLikePdf(new Uint8Array([0x0a, 0x20, ...PDF]))).toBe(true);
    expect(looksLikePdf(new TextEncoder().encode("<!DOCTYPE html><html>"))).toBe(false);
    expect(classifyPdfResponse(200, PDF)).toEqual({ ok: true });
  });

  it("401·403·그 밖 4xx·웹 페이지는 blocked · 404·410은 gone · 408·429·5xx는 잠깐의 실패", () => {
    expect(classifyPdfResponse(403, null)).toMatchObject({ ok: false, transient: false, reason: "blocked" });
    expect(classifyPdfResponse(401, null)).toMatchObject({ transient: false, reason: "blocked" });
    expect(classifyPdfResponse(451, null)).toMatchObject({ transient: false, reason: "blocked" });
    expect(classifyPdfResponse(200, new TextEncoder().encode("<html>bot check</html>"))).toMatchObject({ transient: false, reason: "blocked" });
    expect(classifyPdfResponse(404, null)).toMatchObject({ transient: false, reason: "gone" });
    expect(classifyPdfResponse(410, null)).toMatchObject({ transient: false, reason: "gone" });
    for (const s of [408, 429, 500, 503]) expect(classifyPdfResponse(s, null)).toMatchObject({ ok: false, transient: true });
  });

  it("잠깐의 실패(5xx·시간 초과)는 던진다 — 큐의 마지막 시도면 blocked로 metadata에 잇는다 · arXiv 정본은 마지막 시도에도 던진다(그것은 고장)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "external", s2Id: "S-WRIST", openAccessPdfUrl: "https://research-repository.st-andrews.ac.uk/x.pdf" }).returning();
    const busy = deps({ fetchPdfUrl: vi.fn(async () => { throw new Error("pdf url HTTP 503"); }) });
    await expect(makeSteps(busy).fetch_pdf(db, p.id, { lastTry: false })).rejects.toThrow(/503/);
    expect([(await paperOf(db, p.id)).noPdfReason, await jobs(db, p.id)]).toEqual([null, []]);
    await makeSteps(busy).fetch_pdf(db, p.id, { lastTry: true });
    expect([(await paperOf(db, p.id)).noPdfReason, await jobs(db, p.id)]).toEqual(["blocked", ["metadata"]]);
    const [a] = await db.insert(papers).values({ kind: "external", arxivId: "1706.03762" }).returning();
    const arxivDown = deps({ fetchPdf: vi.fn(async () => { throw new Error("arxiv HTTP 503"); }) });
    await expect(makeSteps(arxivDown).fetch_pdf(db, a.id, { lastTry: true })).rejects.toThrow(/503/);
    expect((await paperOf(db, a.id)).noPdfReason).toBeNull();
  });

  it("fetchPdfFromUrl — 갈래대로 바이트 · NoPdfError · 보통 Error(리다이렉트는 fetch 기본으로 따라간다)", async () => {
    const res = (status: number, body: BodyInit | null, type = "application/pdf") => async () => new Response(body, { status, headers: { "content-type": type } });
    expect(Array.from(await fetchPdfFromUrl("https://x.edu/a.pdf", res(200, PDF.buffer as ArrayBuffer, "application/octet-stream") as unknown as typeof fetch))).toEqual(Array.from(PDF));
    await expect(fetchPdfFromUrl("https://dl.acm.org/x", res(403, "forbidden") as unknown as typeof fetch)).rejects.toBeInstanceOf(NoPdfError);
    await expect(fetchPdfFromUrl("https://hal.science/x", res(200, "<html>", "application/pdf") as unknown as typeof fetch)).rejects.toMatchObject({ reason: "blocked" });
    await expect(fetchPdfFromUrl("https://x.org/gone", res(404, "") as unknown as typeof fetch)).rejects.toMatchObject({ reason: "gone" });
    const transient = fetchPdfFromUrl("https://x.org/busy", res(503, "") as unknown as typeof fetch);
    await expect(transient).rejects.toThrow(/503/);
    await expect(transient).rejects.not.toBeInstanceOf(NoPdfError);
  });
});

describe("metadata — 수집 입구가 아는 S2 신원으로만(제목 검색 없음)", () => {
  it("arXiv ID 없는 논문 · S2 id 있음 · 서지 없음 → resolve에 known을 넘긴다 · 본문 없이 ready · s2_id 기록 · embed·cwc", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "external", s2Id: "S-ACM", doi: "10.1145/108844.108874", noPdfReason: "no_open_pdf" }).returning();
    const d = deps();
    await makeSteps(d).metadata(db, p.id);
    expect(d.resolve).toHaveBeenCalledWith("", null, { known: { s2Id: "S-ACM", doi: "10.1145/108844.108874" } });
    const after = await paperOf(db, p.id);
    expect(after).toMatchObject({ status: "ready", title: "The Information Visualizer", metaSource: "s2_id", metaConfirmedAt: null, noPdfReason: "no_open_pdf" });
    expect(await jobs(db, p.id)).toEqual(["embed", "cwc"]);
  });

  it("S2에 날짜가 없고 해만 있으면 해를 쓴다(arXiv 달도 없을 때) — 지도 시간 축에 자리가 서게", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "external", s2Id: "S-OLD", noPdfReason: "no_open_pdf" }).returning();
    await makeSteps(deps({ resolve: vi.fn(async () => ({ meta: { ...META, s2Id: "S-OLD", publicationDate: null, year: 1991 }, source: "s2_id" as const })) })).metadata(db, p.id);
    expect((await paperOf(db, p.id)).publicationDate).toBe("1991");
  });

  it("S2가 이제 arXiv ID를 주면 arXiv 논문이 된다 — 까닭을 지우고 fetch_pdf(arXiv)로", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "external", s2Id: "S-EAR", noPdfReason: "no_open_pdf" }).returning();
    await makeSteps(deps({ resolve: vi.fn(async () => ({ meta: { ...META, s2Id: "S-EAR", arxivId: "2108.05432" }, source: "s2_id" as const })) })).metadata(db, p.id);
    const after = await paperOf(db, p.id);
    expect([after.arxivId, after.noPdfReason, after.status]).toEqual(["2108.05432", null, "processing"]);
    expect(await jobs(db, p.id)).toEqual(["fetch_pdf"]);
  });

  it("arXiv 논문도 입구가 아는 S2 신원이 있으면 그 신원으로(EarDynamic 실사고) · S2 신원이 없거나 제목 검색으로 붙었던 논문은 종전 길(known 없음)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ kind: "external", s2Id: "S-EAR", doi: "10.1145/3448098", arxivId: "2108.05432", firstPage: "x" }).returning();
    const [b] = await db.insert(papers).values({ kind: "uploaded", s2Id: "S2", firstPage: "y", metaSource: "title_match" }).returning();
    const [c] = await db.insert(papers).values({ kind: "external", arxivId: "1706.03762", firstPage: "z" }).returning();
    const d = deps();
    for (const p of [a, b, c]) await makeSteps(d).metadata(db, p.id);
    expect(d.resolve).toHaveBeenNthCalledWith(1, "x", "2108.05432", { known: { s2Id: "S-EAR", doi: "10.1145/3448098" } });
    expect(d.resolve).toHaveBeenNthCalledWith(2, "y", null, undefined);
    expect(d.resolve).toHaveBeenNthCalledWith(3, "z", "1706.03762", undefined);
  });

  it("S2 레코드가 arXiv ID를 몰라도 이미 아는 arXiv ID는 지우지 않는다 — PDF를 그 ID로 받았다(EarDynamic 실사고)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "external", arxivId: "2108.05432", firstPage: "EarDynamic\n…" }).returning();
    await makeSteps(deps({ resolve: vi.fn(async () => ({ meta: { ...META, s2Id: "S-OTHER", arxivId: null }, source: "title_match" as const })) })).metadata(db, p.id);
    expect((await paperOf(db, p.id)).arxivId).toBe("2108.05432");
  });

  it("resolve 0단 — known이면 S2 id → DOI만 묻고 제목 검색을 부르지 않는다 · 둘 다 모르면 null(needs_review)", async () => {
    const byTitle = vi.fn(async () => META);
    const byS2Id = vi.fn(async (id: string) => (id === "S-ACM" ? META : null));
    const byDoi = vi.fn(async (doi: string) => (doi === "10.1/x" ? { ...META, s2Id: "S-DOI" } : null));
    const d = { byId: vi.fn(async () => null), byTitle, byS2Id, byDoi };
    expect(await resolveMetadataWithSource("Some Title\nBody", d, null, { known: { s2Id: "S-ACM", doi: null } })).toEqual({ meta: META, source: "s2_id" });
    expect((await resolveMetadataWithSource("", d, null, { known: { s2Id: "S-NONE", doi: "10.1/x" } }))?.meta.s2Id).toBe("S-DOI");
    expect(await resolveMetadataWithSource("Some Title\nBody", d, null, { known: { s2Id: "S-NONE", doi: null } })).toBeNull();
    expect(byTitle).not.toHaveBeenCalled();
  });

  it("resolve 0단 — S2가 그 신원을 모르는 arXiv 논문은 종전 사슬로 이어진다(arXiv 서지라도 붙는다 — needs_review로 떨어지지 않게)", async () => {
    const d = { byId: vi.fn(async () => null), byTitle: vi.fn(async () => null), byS2Id: vi.fn(async () => null), byDoi: vi.fn(async () => null),
      arxiv: vi.fn(async (id: string) => ({ ...META, s2Id: null, arxivId: id, title: "EarDynamic" })) };
    const r = await resolveMetadataWithSource("", d, "2108.05432", { known: { s2Id: "S-GONE", doi: null } });
    expect([r?.source, r?.meta.arxivId]).toEqual(["arxiv_api", "2108.05432"]);
    expect(d.byS2Id).toHaveBeenCalledWith("S-GONE");
  });
});

describe("embed — 초록도 본문도 없으면 제목", () => {
  it("서지만 있는 논문(초록 없음)은 제목으로 벡터를 만든다 · 초록이 있으면 초록", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ kind: "external", title: "Title Only Paper", noPdfReason: "no_open_pdf" }).returning();
    const [b] = await db.insert(papers).values({ kind: "external", title: "With Abstract", abstract: "An abstract.", noPdfReason: "blocked" }).returning();
    const d = deps();
    await makeSteps(d).embed(db, a.id);
    await makeSteps(d).embed(db, b.id);
    expect(d.embed).toHaveBeenNthCalledWith(1, "Title Only Paper");
    expect(d.embed).toHaveBeenNthCalledWith(2, "An abstract.");
  });
});

describe("PDF 붙이기 — 서지만 있는 논문의 까닭을 지우고 보통 사슬", () => {
  it("까닭·시각을 지우고 processing + extract — 그 뒤 metadata는 S2 신원 그대로(s2_id — 제목 검색 없음)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      kind: "external", status: "ready", s2Id: "S-ACM", metaSource: "s2_id", noPdfReason: "blocked", noPdfAt: new Date(),
    }).returning();
    expect(isBibliographyOnly(p)).toBe(true);
    await attachPdfToPaper(db, p.id, PDF, fs.mkdtempSync(path.join(os.tmpdir(), "pw-attach-")));
    const after = await paperOf(db, p.id);
    expect([after.noPdfReason, after.noPdfAt, after.status, after.pdfPath != null]).toEqual([null, null, "processing", true]);
    expect(isBibliographyOnly(after)).toBe(false);
    expect(await jobs(db, p.id)).toEqual(["extract"]);
    const d = deps();
    await db.update(papers).set({ firstPage: "The Information Visualizer\n…" }).where(eq(papers.id, p.id));
    await makeSteps(d).metadata(db, p.id);
    expect(d.resolve).toHaveBeenCalledWith("The Information Visualizer\n…", null, { known: { s2Id: "S-ACM", doi: null } });
  });
});

describe("arXiv ID 한 규칙 — S2 응답 매퍼 전부(s2ArxivIdOf)", () => {
  it("externalIds.ArXiv가 먼저 · 없으면 공개 PDF가 arXiv 주소일 때 그 ID(판 접미는 뗀다) · arXiv가 아닌 주소는 null", () => {
    expect(s2ArxivIdOf("1706.03762", "https://arxiv.org/pdf/2108.05432")).toBe("1706.03762");
    expect(s2ArxivIdOf(undefined, "https://arxiv.org/pdf/2108.05432")).toBe("2108.05432");
    expect(s2ArxivIdOf(null, "http://arxiv.org/pdf/2108.05432v2.pdf")).toBe("2108.05432");
    expect(s2ArxivIdOf(null, "https://dl.acm.org/doi/pdf/10.1145/1.2")).toBeNull();
    expect(s2ArxivIdOf("", "")).toBeNull();
  });

  it("EarDynamic(2021 — externalIds에 ArXiv 없음, openAccessPdf arXiv 주소)은 서지·참고문헌·추천 후보·묶음 사실 어디서나 arXiv 논문", () => {
    const raw = { paperId: "S-EAR", title: "EarDynamic", externalIds: { DOI: "10.1/ear" }, openAccessPdf: { url: "https://arxiv.org/pdf/2108.05432", status: "GREEN" } };
    expect(toPaperMeta(raw)?.arxivId).toBe("2108.05432");
    expect(toReferenceItem({ citedPaper: raw })?.citedArxivId).toBe("2108.05432");
    expect(toCandidatePaper(raw)?.arxivId).toBe("2108.05432");
    expect(toBatchFacts([raw], ["S-EAR"]).get("S-EAR")?.arxivId).toBe("2108.05432");
  });

  it("수집 규칙 — 신원(arXiv·S2 id·DOI) 또는 공개 PDF 주소가 있으면 들인다 · 받을 곳은 arXiv → 주소 → 없음", () => {
    expect([canCollect({ s2Id: "S" }), canCollect({ doi: "10.1/x" }), canCollect({ openAccessPdfUrl: "https://x" }), canCollect({})]).toEqual([true, true, true, false]);
    expect([pdfSourceOf({ arxivId: "1", openAccessPdfUrl: "u" }), pdfSourceOf({ openAccessPdfUrl: "u" }), pdfSourceOf({})]).toEqual(["arxiv", "url", null]);
  });
});
