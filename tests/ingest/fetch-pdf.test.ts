import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchArxivPdf } from "@/ingest/fetch-pdf";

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
});
