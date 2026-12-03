import { describe, it, expect, vi, afterEach } from "vitest";
import { arxivPdfUrl, fetchArxivLatestPdf, fetchArxivPdf, fetchArxivVersionPdf } from "@/ingest/fetch-pdf";

afterEach(() => vi.restoreAllMocks());

describe("fetchArxivPdf", () => {
  it("arxiv.org/pdf/{id}에서 PDF 바이트를 받아온다", async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // %PDF
    // 바디로 ArrayBuffer를 넘긴다 — 일부 런타임에서 Uint8Array 바디가 arrayBuffer()로 빈 버퍼가 되는 걸 피함
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(bytes.buffer, { status: 200, headers: { "content-type": "application/pdf" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchArxivPdf("2005.14165");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://arxiv.org/pdf/2005.14165.pdf",
      expect.objectContaining({
        headers: expect.objectContaining({ "user-agent": expect.stringContaining("paper-wiki") }),
      }),
    );
    expect(Array.from(out.slice(0, 4))).toEqual([0x25, 0x50, 0x44, 0x46]);
  });

  it("비-200 응답이면 throw한다", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("nope", { status: 404 })));
    await expect(fetchArxivPdf("9999.99999")).rejects.toThrow(/404/);
  });

  // 2026-12-03 새 설치 리허설: 기본 코퍼스 50편의 PDF를 17초에 받았다(1초에 2~4편) — 인입 fetch_pdf만 arXiv 관문(호출 간 3초 — 안내서
  // 2.6 "3초 간격")과 시간 상한 없이 돌았다. 응답이 멈추면 한 번에 하나만 도는 인입 큐 전체가 선다. 판·정본 받기와 같은 한 벌을 탄다.
  it("arXiv 관문을 먼저 지나고 시간 상한(signal)을 붙인다 — 판·정본 받기와 같은 한 벌", async () => {
    const order: string[] = [];
    const gate = async () => { order.push("gate"); };
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      order.push("fetch");
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer, { status: 200, headers: { "content-type": "application/pdf" } });
    });
    await fetchArxivPdf("2005.14165", { gate, fetch: fetchMock as unknown as typeof fetch });
    expect(order).toEqual(["gate", "fetch"]);
  });

  it("PDF가 아닌 응답(200 text/html — 사람 확인 쪽)이면 던진다 — 인입이 다시 해 본다", async () => {
    const html = (async () => new Response("<html>verify</html>", { status: 200, headers: { "content-type": "text/html" } })) as unknown as typeof fetch;
    await expect(fetchArxivPdf("2005.14165", { gate: async () => {}, fetch: html })).rejects.toThrow(/PDF가 아닌 응답/);
  });
});

describe("fetchArxivVersionPdf — 판 PDF(기관 스펙 §16 v1 첫 쪽) · 던지지 않고 실패 갈래를 돌려준다", () => {
  const pdf = () => new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer, { status: 200, headers: { "content-type": "application/pdf" } });

  it("https://arxiv.org/pdf/<id>v<n>.pdf · 같은 UA · arXiv 관문을 먼저 지난다", async () => {
    const order: string[] = [];
    const fetchMock = vi.fn(async () => { order.push("fetch"); return pdf(); });
    const out = await fetchArxivVersionPdf("1412.6980", 1, { fetch: fetchMock as unknown as typeof fetch, gate: async () => { order.push("gate"); } });
    expect(order).toEqual(["gate", "fetch"]);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://arxiv.org/pdf/1412.6980v1.pdf",
      expect.objectContaining({ headers: expect.objectContaining({ "user-agent": expect.stringContaining("paper-wiki") }) }),
    );
    expect(out.ok && Array.from(out.bytes)).toEqual([0x25, 0x50, 0x44, 0x46]);
  });

  it("404·410 같은 4xx = 그 판이 없다(transient false) · 408·429·5xx·PDF 아닌 응답·망 오류 = 일시 장애(transient true)", async () => {
    const gate = async () => {};
    const status = (s: number, headers: Record<string, string> = {}) =>
      fetchArxivVersionPdf("1412.6980", 1, { gate, fetch: (async () => new Response("x", { status: s, headers })) as unknown as typeof fetch });
    expect(await status(404)).toEqual({ ok: false, transient: false, error: "HTTP 404" });
    expect(await status(410)).toMatchObject({ ok: false, transient: false });
    expect(await status(429)).toMatchObject({ ok: false, transient: true, error: "HTTP 429" });
    expect(await status(408)).toMatchObject({ ok: false, transient: true });
    expect(await status(503)).toMatchObject({ ok: false, transient: true });
    expect(await status(200, { "content-type": "text/html" })).toMatchObject({ ok: false, transient: true, error: expect.stringContaining("text/html") });
    const boom = await fetchArxivVersionPdf("1412.6980", 1, { gate, fetch: (async () => { throw new Error("ECONNRESET"); }) as unknown as typeof fetch });
    expect(boom).toEqual({ ok: false, transient: true, error: "ECONNRESET" });
  });
});

describe("arxivPdfUrl · fetchArxivLatestPdf — 판 없는 정본 주소(PDF 다시 받기)", () => {
  it("판이 있으면 <id>v<n>.pdf, 없으면 <id>.pdf — 호스트는 arxiv.org", () => {
    expect(arxivPdfUrl("2312.11805")).toBe("https://arxiv.org/pdf/2312.11805.pdf");
    expect(arxivPdfUrl("2312.11805", null)).toBe("https://arxiv.org/pdf/2312.11805.pdf");
    expect(arxivPdfUrl("2312.11805", 4)).toBe("https://arxiv.org/pdf/2312.11805v4.pdf");
  });

  it("정본 주소 · 같은 UA · 관문을 먼저 지난다 · 실패 갈래는 판 PDF와 같다", async () => {
    const order: string[] = [];
    const ok = vi.fn(async () => {
      order.push("fetch");
      return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer, { status: 200, headers: { "content-type": "application/pdf" } });
    });
    const out = await fetchArxivLatestPdf("2312.11805", { fetch: ok as unknown as typeof fetch, gate: async () => { order.push("gate"); } });
    expect(order).toEqual(["gate", "fetch"]);
    expect(ok).toHaveBeenCalledWith(
      "https://arxiv.org/pdf/2312.11805.pdf",
      expect.objectContaining({ headers: expect.objectContaining({ "user-agent": expect.stringContaining("paper-wiki") }) }),
    );
    expect(out.ok && Array.from(out.bytes)).toEqual([0x25, 0x50, 0x44, 0x46]);
    const gate = async () => {};
    const res = (s: number) => fetchArxivLatestPdf("2312.11805", { gate, fetch: (async () => new Response("x", { status: s })) as unknown as typeof fetch });
    expect(await res(404)).toEqual({ ok: false, transient: false, error: "HTTP 404" });
    expect(await res(429)).toMatchObject({ ok: false, transient: true });
  });
});
